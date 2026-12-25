"""Go IR v1 adapter: ``go build -gcflags=all=-N -l``, then real Delve tracing."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any, BinaryIO

from algoverse.notice import notice as _stderr
from algoverse.diagnostics import format_location

from .gdbmi import MAX_ITEMS, MAX_STEPS, EventLog, enc_value
from .processes import kill_tree, spawn
from .tools import which

_GO_ERROR = re.compile(
    r"^(?:# .+\n)?(?P<file>.+\.go):(?P<line>\d+)(?::(?P<col>\d+))?:\s*(?P<msg>.+)$",
    re.MULTILINE,
)
_RAX = re.compile(r"\bRax\s*=\s*(0x[0-9a-fA-F]+)", re.I)


def find_go() -> str | None:
    return which("go", env_var="ALGOVERSE_GO")


def find_dlv() -> str | None:
    return which("dlv", env_var="ALGOVERSE_DLV")


def replay_captured(path: Path, stream: BinaryIO) -> bytes:
    """Pass the program's captured output to the user, saying so if any of it is lost."""
    try:
        data = path.read_bytes()
    except OSError as exc:
        _stderr(f"could not replay the program's output ({exc})")
        return b""
    try:
        if data:
            stream.write(data)
            stream.flush()
    except OSError:
        pass  # the reader closed the pipe, as it could on the untraced program
    return data


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _runtime_banner(go: str, dlv: str) -> str:
    parts: list[str] = []
    for exe, args in ((go, ["version"]), (dlv, ["version"])):
        try:
            proc = subprocess.run([exe, *args], check=False, capture_output=True, text=True, timeout=3)
            line = next((ln.strip() for ln in (proc.stdout or proc.stderr or "").splitlines() if ln.strip()), exe)
            parts.append(line)
        except (OSError, subprocess.TimeoutExpired):
            parts.append(exe)
    return "; ".join(parts)


def parse_compile_errors(script: Path, blob: str) -> list[str]:
    matches = list(_GO_ERROR.finditer(blob))
    if not matches:
        msg = blob.strip().splitlines()[0][:300] if blob.strip() else "compile error"
        out = [f"ERROR compile error: {msg}", *format_location(str(script), None, None, None)]
        out.append("  confirmed (observed): compile error; the file was not executed")
        return out
    m = matches[0]
    filename = m.group("file") or str(script)
    # go often prints a path relative to cwd
    path = Path(filename)
    if not path.is_file():
        cand = script.parent / path.name
        if cand.is_file():
            path = cand
            filename = str(cand)
    lineno = int(m.group("line"))
    col = int(m.group("col")) if m.group("col") else None
    msg = m.group("msg").strip()
    src = None
    try:
        rows = path.read_text(encoding="utf-8", errors="replace").splitlines()
        if 1 <= lineno <= len(rows):
            src = rows[lineno - 1]
    except OSError:
        src = None
    out = [f"ERROR compile error: {msg}", *format_location(str(path), lineno, src, col)]
    out.append("  confirmed (observed): compile error; the file was not executed")
    return out


def compile_go(go: str, script: Path, out_dir: Path) -> tuple[Path | None, list[str]]:
    from .compile_cache import cached_compile, lone_source

    exe = out_dir / (script.stem + (".exe" if os.name == "nt" else ""))
    errors: list[str] = []

    def build(dest: Path) -> bool:
        # Build by basename from the source directory so a relative path passed
        # to ``algoverse run`` is not mistaken for a package in std.
        cmd = [go, "build", "-gcflags=all=-N -l", "-o", str(dest), script.name]
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True, cwd=str(script.resolve().parent))
        if proc.returncode == 0 and dest.is_file():
            return True
        blob = (proc.stderr or proc.stdout or "").strip() or "compile failed"
        errors.extend(parse_compile_errors(script, blob))
        return False

    if not lone_source(script, ".go"):
        ok = build(exe)
    else:
        ok, _hit = cached_compile(go, script, exe, std="go", flags=("-gcflags=all=-N -l",), build=build)
    if ok and exe.is_file():
        return exe, []
    return None, errors or ["ERROR compile error: compile failed"]


class DelveRPC:
    def __init__(self, sock: socket.socket) -> None:
        self.sock = sock
        self.buf = b""
        self.n = 0

    def call(self, method: str, params: Any | None = None) -> dict[str, Any]:
        self.n += 1
        req = {"method": method, "params": params if params is not None else [{}], "id": self.n}
        self.sock.sendall((json.dumps(req) + "\n").encode("utf-8"))
        while b"\n" not in self.buf:
            chunk = self.sock.recv(16384)
            if not chunk:
                raise RuntimeError(f"delve RPC connection closed during {method}")
            self.buf += chunk
        line, self.buf = self.buf.split(b"\n", 1)
        rec = json.loads(line.decode("utf-8"))
        if rec.get("error"):
            return {"__error__": rec["error"]}
        result = rec.get("result")
        return result if isinstance(result, dict) else {"__raw__": result}


def _state_thread(result: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    state = result.get("State") or result
    if not isinstance(state, dict):
        return {}, {}
    th = state.get("currentThread") or {}
    return state, th if isinstance(th, dict) else {}


def _fn_stem(func: str | None) -> str:
    if not func:
        return "<unknown>"
    name = func.strip()
    if name.startswith("main."):
        name = name[5:]
    return name or "<unknown>"


@lru_cache(maxsize=4096)
def _norm(file: str) -> str:
    # Cached: every step asks about every frame, and resolving asks the filesystem.
    try:
        return str(Path(file).resolve()).replace("\\", "/").lower()
    except (OSError, RuntimeError):
        return file.replace("\\", "/").lower()


def _is_user(file: str, user_files: set[str]) -> bool:
    return bool(file) and _norm(file) in user_files


def _cfg() -> dict[str, Any]:
    return {
        "FollowPointers": True,
        "MaxVariableRecurse": 1,
        "MaxStringLen": 200,
        "MaxArrayValues": MAX_ITEMS,
        "MaxStructFields": 16,
    }


def _parse_int(text: str | None) -> int | None:
    if text is None:
        return None
    s = str(text).strip()
    try:
        if s.lower().startswith("0x"):
            return int(s, 16)
        return int(s)
    except ValueError:
        return None


# reflect.Kind values Delve reports for values it prints exactly.
_BOOL, _FLOATS, _PTR, _STRING = 1, (13, 14), 22, 24
_INTS = range(2, 13)


def _scalar(var: dict[str, Any]) -> tuple[bool, Any]:
    """(True, value) when Delve's text is the whole value; never a guess."""
    kind, raw = var.get("kind"), var.get("value")
    if raw is None:
        return False, None
    text = str(raw)
    if kind in _INTS:
        parsed = _parse_int(text)
        return parsed is not None, parsed
    if kind == _BOOL:
        return text in ("true", "false"), text == "true"
    if kind in _FLOATS:
        try:
            return True, float(text)
        except ValueError:
            return False, None
    if kind == _STRING:
        try:
            whole = int(var.get("len") or 0) <= len(text.encode("utf-8"))
        except (TypeError, ValueError):
            return False, None
        return whole, text
    return False, None


def _nil_pointer(var: dict[str, Any]) -> bool:
    children = var.get("children") or []
    return var.get("kind") == _PTR and bool(children) and str(children[0].get("addr")) == "0"


def _slice_items(var: dict[str, Any]) -> list[Any] | None:
    typ = str(var.get("type") or "")
    if not (typ.startswith("[]") or typ.startswith("[") and "]" in typ):
        return None
    cells = [_scalar(child) for child in var.get("children") or [] if isinstance(child, dict)]
    try:
        length = int(var.get("len") or len(cells))
    except (TypeError, ValueError):
        return None
    if not all(ok for ok, _ in cells) or length != len(cells):
        return None
    return [value for _, value in cells]


def _map_entries(var: dict[str, Any]) -> tuple[list[tuple[Any, Any]], int] | None:
    """Delve returns a map as alternating key, value children. Order is the
    iterator order from that stop, not a defined map order."""
    typ = str(var.get("type") or "")
    if not typ.startswith("map["):
        return None
    children = [c for c in (var.get("children") or []) if isinstance(c, dict)]
    entries: list[tuple[Any, Any]] = []
    for index in range(0, len(children) - 1, 2):
        key_ok, key = _scalar(children[index])
        value_ok, value = _scalar(children[index + 1])
        if not (key_ok and value_ok):
            return None
        entries.append((key, value))
    try:
        declared = int(var.get("len") or len(entries))
    except (TypeError, ValueError):
        declared = len(entries)
    return entries, declared


def _entry_map(entries: list[tuple[Any, Any]]) -> dict[str, Any]:
    return {json.dumps(enc_value(key), sort_keys=True): value for key, value in entries}


def _emit_map_diff(log: EventLog, fr_id: int, loc: dict[str, int], oid: int,
                   old_entries: list[tuple[Any, Any]], new_entries: list[tuple[Any, Any]]) -> None:
    old = {json.dumps(enc_value(key), sort_keys=True): (key, value) for key, value in old_entries}
    new = {json.dumps(enc_value(key), sort_keys=True): (key, value) for key, value in new_entries}
    for ident, (key, value) in new.items():
        prev = old.get(ident)
        if prev is None:
            log.add("obj.mut", "reconstructed", {
                "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                "op": "set", "path": [enc_value(key)], "v": enc_value(value),
            })
        elif prev[1] != value:
            log.add("obj.mut", "reconstructed", {
                "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                "op": "set", "path": [enc_value(key)], "v": enc_value(value), "old": enc_value(prev[1]),
            })
    for ident, (key, value) in old.items():
        if ident not in new:
            log.add("obj.mut", "reconstructed", {
                "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                "op": "delete", "path": [enc_value(key)], "old": enc_value(value),
            })


def trace_go(
    *,
    dlv: str,
    binary: Path,
    source: Path,
    argv: list[str],
    out: Path,
    runtime: str,
    stdin_path: Path | None = None,
) -> int:
    src_text = source.read_text(encoding="utf-8", errors="replace")
    try:
        user_files = {str(source.resolve()).replace("\\", "/").lower()}
    except OSError:
        user_files = {str(source).replace("\\", "/").lower()}
    log = EventLog()
    log.add("session", "observed", {
        "schema": "algoverse.ir",
        "version": "1.0",
        "session": str(uuid.uuid4()),
        "created": __import__("datetime").datetime.now().astimezone().isoformat(timespec="seconds"),
        "producer": {
            "lang": "go",
            "runtime": runtime,
            "adapter": "algoverse-go",
            "adapter_version": "0.2.0b2",
            "backend": "delve-jsonrpc",
            "capabilities": ["frames", "lines", "var.set", "obj.mut:reconstructed", "exceptions"],
        },
        "clock": {"unit": "ns", "kind": "monotonic"},
        "requires": [],
        "options": {"detail": "lines", "scope": "files", "lens": False},
        "limits": {"max_events": MAX_STEPS, "values": {"depth": 3, "items": MAX_ITEMS, "str_len": 200}},
        "entry": str(source.resolve()),
    })
    log.add("source", "observed", {
        "fid": 1,
        "path": str(source.resolve()),
        "sha256": _sha256_text(src_text),
        "lang": "go",
        "text": src_text,
    })
    log.add("checkpoint", "reconstructed", {"objects": [], "lanes": []})
    log.add("lane.start", "observed", {"lane": 0, "kind": "main", "name": "main"})

    sock_bind = socket.socket()
    sock_bind.bind(("127.0.0.1", 0))
    port = sock_bind.getsockname()[1]
    sock_bind.close()

    stdout_f = Path(tempfile.mkstemp(prefix="algoverse-go-out-")[1])
    stderr_f = Path(tempfile.mkstemp(prefix="algoverse-go-err-")[1])
    stdout_f.write_bytes(b"")
    stderr_f.write_bytes(b"")

    cmd = [
        dlv, "exec", str(binary),
        "--headless", "--api-version=2",
        f"--listen=127.0.0.1:{port}",
        "--accept-multiclient",
        "--check-go-version=false",
        "-r", f"stdout:{stdout_f}",
        "-r", f"stderr:{stderr_f}",
    ]
    if stdin_path is not None:
        cmd.extend(["-r", f"stdin:{stdin_path.resolve()}"])
    if argv:
        cmd.append("--")
        cmd.extend(argv)

    proc = spawn(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    rpc: DelveRPC | None = None
    exit_code = 0
    frames_open: dict[str, int] = {}
    pending_return: dict[str, Any] = {}
    next_fr = 1
    last_stack: list[str] = []
    last_line_at: dict[int, int] = {}
    objects: dict[str, Any] = {}
    next_oid = 1
    raised = False
    handled = False
    uncaught = False

    def connect() -> DelveRPC:
        last: OSError | None = None
        for _ in range(80):
            try:
                sock = socket.create_connection(("127.0.0.1", port), timeout=0.25)
                sock.settimeout(10)
                return DelveRPC(sock)
            except OSError as exc:
                last = exc
                time.sleep(0.05)
        raise RuntimeError(f"could not connect to delve on 127.0.0.1:{port}: {last}")

    def loc_of(th: dict[str, Any]) -> dict[str, int]:
        try:
            line = int(th.get("line") or 0)
        except (TypeError, ValueError):
            line = 0
        return {"f": 1, "l": line} if line else {"f": 1}

    missed: set[tuple[str, str]] = set()

    def list_vars() -> list[dict[str, Any]]:
        assert rpc is not None
        rec = rpc.call("RPCServer.ListLocalVars", [{"Scope": {"GoroutineID": -1, "Frame": 0}, "Cfg": _cfg()}])
        if rec.get("__error__"):
            return []
        vars_ = rec.get("Variables") or []
        return [v for v in vars_ if isinstance(v, dict)]

    def list_args() -> list[dict[str, Any]]:
        assert rpc is not None
        rec = rpc.call("RPCServer.ListFunctionArgs", [{"Scope": {"GoroutineID": -1, "Frame": 0}, "Cfg": _cfg()}])
        if rec.get("__error__"):
            return []
        args = rec.get("Args") or []
        return [v for v in args if isinstance(v, dict)]

    def rax_int() -> int | None:
        assert rpc is not None
        rec = rpc.call("RPCServer.ListRegisters", [{}])
        text = rec.get("Registers") or ""
        m = _RAX.search(str(text))
        if not m:
            return None
        try:
            return int(m.group(1), 16)
        except ValueError:
            return None

    budget = float(os.environ.get("ALGOVERSE_RUN_TIMEOUT") or 0)
    deadline = time.monotonic() + budget if budget > 0 else None
    timed_out = False

    def command(name: str) -> dict[str, Any]:
        assert rpc is not None
        # The program runs for as long as this takes, so only the user's
        # --timeout bounds it.
        rpc.sock.settimeout(None if deadline is None else max(0.01, deadline - time.monotonic()))
        try:
            return rpc.call("RPCServer.Command", [{"name": name}])
        finally:
            rpc.sock.settimeout(10)

    def sync_frames(stack_names: list[str], th: dict[str, Any]) -> None:
        nonlocal next_fr
        prev_root = list(reversed(last_stack))
        new_root = list(reversed(stack_names))
        common = 0
        while common < len(prev_root) and common < len(new_root) and prev_root[common] == new_root[common]:
            common += 1
        for name in reversed(prev_root[common:]):
            fr_id = frames_open.pop(name, None)
            if fr_id is None:
                continue
            payload: dict[str, Any] = {"lane": 0, "fr": fr_id, "how": "return"}
            ret = pending_return.pop(name, None)
            if ret is not None:
                payload["v"] = enc_value(ret)
            log.add("frame.exit", "observed", payload)
        for name in new_root[common:]:
            fr_id = next_fr
            next_fr += 1
            frames_open[name] = fr_id
            args_enc = []
            if name == _fn_stem((th.get("function") or {}).get("name") if isinstance(th.get("function"), dict) else None) or True:
                for a in list_args():
                    n = str(a.get("name") or "")
                    if not n or n.startswith("~"):
                        continue
                    ok, value = _scalar(a)
                    if ok or _nil_pointer(a):
                        args_enc.append({"name": n, "v": enc_value(value)})
                    elif _slice_items(a) is None and _map_entries(a) is None:
                        missed.add((n, str(a.get("type") or "unknown type")))
            log.add("frame.enter", "observed", {
                "lane": 0,
                "fr": fr_id,
                "fn": {"name": name, "qualname": name, "fid": 1, "line": int(th.get("line") or 0) or 1},
                "args": args_enc,
                "loc": loc_of(th),
            })
        last_stack[:] = stack_names

    def snapshot_slices(fr_id: int, variables: list[dict[str, Any]], loc: dict[str, int]) -> None:
        nonlocal next_oid
        for var in variables:
            name = str(var.get("name") or "")
            if not name or name.startswith("~"):
                continue
            items = _slice_items(var)
            mapped = _map_entries(var)
            if mapped is not None:
                entries, declared = mapped
                trunc = declared > len(entries)
                key = f"{fr_id}:{name}"
                encoded = [[enc_value(k), enc_value(v)] for k, v in entries[:MAX_ITEMS]]
                snap = {"kind": "dict", "entries": encoded, "len": declared}
                if trunc:
                    snap["trunc"] = True
                if key not in objects:
                    oid = next_oid
                    next_oid += 1
                    objects[key] = {"oid": oid, "entries": entries, "trunc": trunc}
                    log.add("obj.new", "reconstructed", {
                        "lane": 0, "fr": fr_id, "loc": loc, "oid": oid, "gen": 1,
                        "type": {"name": str(var.get("type") or "map"), "kind": "dict"},
                        "snap": snap,
                    })
                    log.add("var.set", "reconstructed", {
                        "lane": 0, "fr": fr_id, "loc": loc, "scope": "local",
                        "name": name, "v": {"t": "ref", "oid": oid},
                    })
                    continue
                old_entries = objects[key]["entries"]
                old_trunc = objects[key]["trunc"]
                oid = objects[key]["oid"]
                if old_trunc or trunc or _entry_map(old_entries) != _entry_map(entries):
                    if old_trunc or trunc:
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0, "fr": fr_id, "loc": loc, "oid": oid, "op": "replace", "snap": snap,
                        })
                    else:
                        _emit_map_diff(log, fr_id, loc, oid, old_entries, entries)
                    objects[key]["entries"] = entries
                    objects[key]["trunc"] = trunc
                continue
            if items is None:
                ok, value = _scalar(var)
                if ok or _nil_pointer(var):
                    encoded_value = enc_value(value)
                    key = f"var:{fr_id}:{name}"
                    if objects.get(key) != json.dumps(encoded_value):
                        objects[key] = json.dumps(encoded_value)
                        log.add("var.set", "observed", {
                            "lane": 0, "fr": fr_id, "loc": loc, "scope": "local",
                            "name": name, "v": encoded_value,
                        })
                else:
                    missed.add((name, str(var.get("type") or "unknown type")))
                continue
            key = f"{fr_id}:{name}"
            items_enc = [enc_value(x) for x in items[:MAX_ITEMS]]
            if key not in objects:
                oid = next_oid
                next_oid += 1
                objects[key] = {"oid": oid, "items": items}
                log.add("obj.new", "reconstructed", {
                    "lane": 0, "fr": fr_id, "loc": loc, "oid": oid, "gen": 1,
                    "type": {"name": str(var.get("type") or "slice"), "kind": "list"},
                    "snap": {"kind": "list", "items": items_enc, "len": len(items)},
                })
                log.add("var.set", "reconstructed", {
                    "lane": 0, "fr": fr_id, "loc": loc, "scope": "local",
                    "name": name, "v": {"t": "ref", "oid": oid},
                })
            else:
                old = objects[key]["items"]
                oid = objects[key]["oid"]
                if old != items:
                    # Same length: one write per changed slot. Otherwise one replace.
                    n = len(items) if len(old) == len(items) else 0
                    for i in range(min(n, MAX_ITEMS)):
                        ov = old[i] if i < len(old) else None
                        nv = items[i] if i < len(items) else None
                        if ov != nv:
                            rec: dict[str, Any] = {
                                "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                                "op": "set", "path": [i], "v": enc_value(nv),
                            }
                            if ov is not None:
                                rec["old"] = enc_value(ov)
                            log.add("obj.mut", "reconstructed", rec)
                    objects[key]["items"] = items
                    if len(old) != len(items):
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                            "op": "replace",
                            "snap": {"kind": "list", "items": items_enc, "len": len(items)},
                        })

    def user_stack_from() -> tuple[list[str], dict[str, Any]]:
        assert rpc is not None
        rec = rpc.call("RPCServer.Stacktrace", [{"id": -1, "depth": 32}])
        locs = rec.get("Locations") or []
        names: list[str] = []
        top_user: dict[str, Any] = {}
        if isinstance(locs, list):
            for fr in locs:
                if not isinstance(fr, dict):
                    continue
                file = str(fr.get("file") or "")
                if _is_user(file, user_files):
                    fn = _fn_stem((fr.get("function") or {}).get("name") if isinstance(fr.get("function"), dict) else None)
                    names.append(fn)
                    if not top_user:
                        top_user = fr
        return names, top_user

    try:
        rpc = connect()
        ver = rpc.call("RPCServer.GetVersion", [{}])
        _ = ver
        bp = rpc.call("RPCServer.CreateBreakpoint", [{"Breakpoint": {"FunctionName": "main.main"}}])
        if bp.get("__error__"):
            raise RuntimeError(f"could not set main.main breakpoint: {bp['__error__']}")
        result = command("continue")
        steps = 0
        while steps < MAX_STEPS:
            if deadline is not None and time.monotonic() >= deadline:
                raise TimeoutError
            state, th = _state_thread(result)
            if state.get("exited"):
                exit_code = int(state.get("exitStatus") or 0)
                break
            if result.get("__error__"):
                log.add("diag", "observed", {
                    "level": "error", "code": "delve_error",
                    "message": str(result.get("__error__")),
                    "component": "adapter",
                    "data": {"category": "runtime", "certainty": "confirmed"},
                })
                break
            fn_full = ""
            if isinstance(th.get("function"), dict):
                fn_full = str(th["function"].get("name") or "")
            file = str(th.get("file") or "")
            is_user = _is_user(file, user_files)
            names, top_user = user_stack_from()
            # Panic
            if (fn_full == "runtime.gopanic" or fn_full.endswith("gopanic")) and not raised:
                log.add("exc.raise", "observed", {
                    "lane": 0,
                    "fr": frames_open.get(names[0], 0) if names else 0,
                    "loc": loc_of(top_user) if top_user else {"f": 1},
                    "exc": {"type": "panic", "msg": "panic"},
                })
                raised = True
            if raised and not handled and is_user:
                log.add("exc.handled", "observed", {
                    "lane": 0,
                    "fr": frames_open.get(names[0], 0) if names else 0,
                    "loc": loc_of(th), "exc": {"type": "panic"}})
                handled = True

            sync_frames(names, top_user or th)
            if is_user:
                stem = _fn_stem(fn_full)
                fr_id = frames_open.get(stem, 0)
                loc = loc_of(th)
                line_no = loc.get("l")
                if line_no and last_line_at.get(fr_id) != line_no:
                    log.add("line", "observed", {"lane": 0, "fr": fr_id, "loc": loc})
                    last_line_at[fr_id] = line_no
                snapshot_slices(fr_id, list_vars() + list_args(), loc)

            steps += 1
            # Decide next command
            if is_user:
                stem = _fn_stem(fn_full)
                # Step out of non-main user functions at a return line so RAX
                # holds the integer result when we land back in the caller.
                src_line = ""
                try:
                    rows = src_text.splitlines()
                    ln = int(th.get("line") or 0)
                    if 1 <= ln <= len(rows):
                        src_line = rows[ln - 1].strip()
                except (TypeError, ValueError):
                    src_line = ""
                if stem not in {"main", ""} and (src_line.startswith("return") or src_line.startswith("panic(")):
                    if stem not in {"main"} and src_line.startswith("return"):
                        result = command("stepOut")
                        val = rax_int()
                        if val is not None:
                            pending_return[stem] = val
                        continue
                result = command("step")
            else:
                result = command("stepOut")
        else:
            log.add("gap", "observed", {
                "lane": 0, "reason": "max_events", "scope": "events",
                "detail": f"stopped after {MAX_STEPS} debugger steps",
            })
            # Recording stops here; the program still runs to its own end.
            result = command("continue")
            state, _th = _state_thread(result)
            if state.get("exited"):
                exit_code = int(state.get("exitStatus") or 0)
    except Exception as exc:  # noqa: BLE001
        if isinstance(exc, TimeoutError) and deadline is not None and time.monotonic() >= deadline:
            timed_out, exit_code = True, 124
            sys.stderr.write(f"algoverse: stopped the program after {budget:g}s (--timeout); the recording holds what ran until then\n")
            log.add("gap", "observed", {
                "lane": 0, "reason": "timeout", "scope": "events",
                "detail": f"stopped the program after {budget:g}s (--timeout)",
            })
        else:
            log.add("gap", "observed", {
                "lane": 0, "reason": "tracer_error", "scope": "events",
                "detail": "the debugger stopped answering; the rest of the run is not recorded",
            })
            sys.stderr.write(f"algoverse: ERROR tracer stopped: {type(exc).__name__}: {exc}. The recording is incomplete.\n")
            log.add("diag", "observed", {
                "level": "error", "code": "tracer_error", "message": str(exc),
                "component": "adapter",
                "data": {"category": "runtime", "certainty": "confirmed"},
            })
            if exit_code == 0:
                exit_code = 1
    finally:
        if rpc is not None:
            try:
                rpc.call("RPCServer.Detach", [{"Kill": True}])
            except Exception:  # noqa: BLE001, S110 - kill_tree below ends Delve whether or not it answered
                pass
            try:
                rpc.sock.close()
            except OSError:
                pass
        try:
            kill_tree(proc)  # the debuggee is Delve's child
            proc.wait(timeout=3)
        except (OSError, subprocess.TimeoutExpired):  # already gone, or slow to die after the kill
            pass
        # Replay captured inferior IO to the user
        replay_captured(stdout_f, sys.stdout.buffer)
        err_b = replay_captured(stderr_f, sys.stderr.buffer)
        uncaught = exit_code == 2 and (err_b.startswith(b"panic: ") or b"\npanic: " in err_b)
        for p in (stdout_f, stderr_f):
            try:
                p.unlink()
            except OSError:
                pass

    for name, fr_id in reversed(list(frames_open.items())):
        payload = {"lane": 0, "fr": fr_id, "how": "return"}
        ret = pending_return.get(name)
        if ret is not None:
            payload["v"] = enc_value(ret)
        log.add("frame.exit", "observed", payload)
    log.add("lane.end", "observed", {"lane": 0})
    if timed_out:
        outcome = "timeout"
    elif uncaught or (raised and not handled and exit_code != 0):
        outcome = "exception"
    else:
        outcome = "return"
    for name, type_text in sorted(missed):
        log.add("gap", "observed", {
            "lane": 0, "reason": "unsupported", "scope": "objects",
            "detail": f"the local {name} ({type_text}) is not recorded",
        })
    complete = not any(e.get("k") == "gap" for e in log.events)
    log.add("session.end", "observed", {
        "outcome": outcome, "complete": complete,
        "events": len(log.events) + 1, "dropped": 0, "exit_code": exit_code,
    })
    log.save(out)
    return int(exit_code)


def run_go(script: Path, argv: list[str], *, save: str | None, open_browser: bool, stdin_path: Path | None = None) -> int:
    go = find_go()
    if not go:
        _stderr("ERROR toolchain missing: go is not on PATH")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    dlv = find_dlv()
    if not dlv:
        _stderr("ERROR toolchain missing: dlv is not on PATH (required to trace Go)")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        _stderr("  hint: install Delve user-level (go install github.com/go-delve/delve/cmd/dlv@latest)")
        _stderr("        and set ALGOVERSE_TOOLCHAIN_DIR or ALGOVERSE_DLV")
        return 2
    tmp = None
    if save:
        out = Path(save)
    else:
        fd, name = tempfile.mkstemp(prefix="algoverse-", suffix=".avtrace")
        os.close(fd)
        tmp = Path(name)
        out = tmp
    work = Path(tempfile.mkdtemp(prefix="algoverse-go-"))
    try:
        exe, errors = compile_go(go, script, work)
        if exe is None:
            for line in errors:
                _stderr(line)
            return 1
        rc = trace_go(
            dlv=dlv, binary=exe, source=script, argv=argv, out=out,
            runtime=_runtime_banner(go, dlv), stdin_path=stdin_path,
        )
        if open_browser and out.is_file():
            try:
                from algoverse.cli import cmd_open
                cmd_open(str(out), out=None, open_browser=True, theme="dark", print_uri=False)
            except Exception as exc:  # noqa: BLE001
                _stderr(f"WARNING could not open Studio: {exc}")
        return int(rc)
    finally:
        if tmp is not None:
            try:
                tmp.unlink()
            except OSError:
                pass
        try:
            shutil.rmtree(work, ignore_errors=True)
        except OSError:
            pass
