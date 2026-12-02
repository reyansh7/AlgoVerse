"""Shared GDB/MI tracer for the C and C++ IR v1 adapters.

This is real debugger tracing: the program is compiled with debug symbols
and stepped under GDB's machine interface. It is not a source-level fake.
The client is written against GDB 7.6+ (laptop MinGW is 7.6.1) and GDB 16.
"""
from __future__ import annotations

import hashlib
import json
import queue
import re
import subprocess
import sys
import threading
import time
import datetime
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

MAX_STEPS = 20000
MAX_ITEMS = 32
_MI_LINE = re.compile(r"^\d*[\^*+=~@&]|^[(]gdb[)]")
_GLUED_STREAM = re.compile(r'([~@&])"(?:\\.|[^"\\])*"')
_THREAD_EXIT = re.compile(r"\s*\[Thread .+ exited with code \d+\]\s*")


def _unescape_mi(text: str) -> str:
    return text.replace(r"\n", "\n").replace(r"\t", "\t").replace(r"\"", '"').replace(r"\\", "\\")


def _debugger_note(text: str) -> bool:
    """GDB/MI chatter that is not the program's own stdout."""
    s = text.strip()
    if not s or s.startswith("(gdb)"):
        return True
    rest = _THREAD_EXIT.sub("", s).strip()
    return rest == "" and _THREAD_EXIT.search(s) is not None


def program_text(line: str) -> str:
    """Inferior text from one read line, with debugger streams removed.

    A program that prints no trailing newline can share a line with a GDB
    console record (``~"..."``). That record is the debugger, not the program.
    A target stream (``@"..."``) is the program and is kept. A line that is
    already only debugger chatter yields an empty string.
    """
    if _GLUED_STREAM.search(line):
        parts: list[str] = []
        pos = 0
        for m in _GLUED_STREAM.finditer(line):
            parts.append(line[pos:m.start()])
            if m.group(1) == "@":
                parts.append(_unescape_mi(m.group(0)[2:-1]))
            pos = m.end()
        parts.append(line[pos:])
        return _THREAD_EXIT.sub("", "".join(parts))
    if _debugger_note(line) or _MI_LINE.match(line.strip()):
        return ""
    return line + "\n"
_HEX = re.compile(r"^0x[0-9a-fA-F]+$")
_INT = re.compile(r"^-?\d+$")


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _now_ns() -> int:
    return time.perf_counter_ns()


class EventLog:
    def __init__(self) -> None:
        self.events: list[dict[str, Any]] = []
        self.t0 = _now_ns()

    def add(self, k: str, p: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        ev: dict[str, Any] = {"seq": len(self.events), "k": k}
        if k != "session":
            ev["t"] = max(0, _now_ns() - self.t0)
            ev["p"] = p
        else:
            ev["p"] = p
        if payload:
            ev.update(payload)
        self.events.append(ev)
        return ev

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        text = "".join(json.dumps(ev, ensure_ascii=False, separators=(",", ":")) + "\n" for ev in self.events)
        path.write_text(text, encoding="utf-8")


def parse_mi_results(payload: str) -> dict[str, Any]:
    """Parse the ``k=v,k=v`` tail of a GDB/MI record into a dict."""
    values, _ = _parse_tuple_body(payload, 0, end_char=None)
    return values


def _skip_ws(s: str, i: int) -> int:
    while i < len(s) and s[i] in " \t":
        i += 1
    return i


def _parse_value(s: str, i: int) -> tuple[Any, int]:
    i = _skip_ws(s, i)
    if i >= len(s):
        return "", i
    ch = s[i]
    if ch == '"':
        return _parse_cstring(s, i)
    if ch == "{":
        return _parse_tuple(s, i)
    if ch == "[":
        return _parse_list(s, i)
    # bare token (rare)
    j = i
    while j < len(s) and s[j] not in ",}]":
        j += 1
    return s[i:j], j


def _parse_cstring(s: str, i: int) -> tuple[str, int]:
    assert s[i] == '"'
    i += 1
    out: list[str] = []
    while i < len(s):
        ch = s[i]
        if ch == "\\":
            if i + 1 >= len(s):
                break
            nxt = s[i + 1]
            mapping = {"n": "\n", "t": "\t", "r": "\r", "\\": "\\", '"': '"'}
            out.append(mapping.get(nxt, nxt))
            i += 2
            continue
        if ch == '"':
            return "".join(out), i + 1
        out.append(ch)
        i += 1
    return "".join(out), i


def _parse_tuple(s: str, i: int) -> tuple[Any, int]:
    assert s[i] == "{"
    values, j = _parse_tuple_body(s, i + 1, end_char="}")
    return values, j


def _parse_tuple_body(s: str, i: int, end_char: str | None) -> tuple[dict[str, Any] | list[Any], int]:
    """Parse either ``k=v,k=v`` or a comma-separated list of values inside ``{}``."""
    i = _skip_ws(s, i)
    # Detect list-of-values vs key=value. GDB uses {k=v} or {1, 2} rarely in results
    # (arrays appear as c-strings in value=). Tuples are key=value.
    items: dict[str, Any] = {}
    order: list[Any] = []
    saw_eq = False
    while i < len(s):
        i = _skip_ws(s, i)
        if i >= len(s):
            break
        if end_char and s[i] == end_char:
            return (items if saw_eq else order), i + 1
        if s[i] == ",":
            i += 1
            continue
        # key=value or a bare value
        # read key / value start
        if s[i] in '"{[':
            val, i = _parse_value(s, i)
            order.append(val)
            continue
        # ident
        j = i
        while j < len(s) and (s[j].isalnum() or s[j] in "_-"):
            j += 1
        ident = s[i:j]
        j = _skip_ws(s, j)
        if j < len(s) and s[j] == "=":
            saw_eq = True
            val, i = _parse_value(s, j + 1)
            # Repeated keys (e.g. multiple frame=) become lists.
            if ident in items:
                prev = items[ident]
                if not isinstance(prev, list):
                    items[ident] = [prev, val]
                else:
                    prev.append(val)
            else:
                items[ident] = val
        else:
            order.append(ident)
            i = j
    return (items if saw_eq else order), i


def _parse_list(s: str, i: int) -> tuple[list[Any], int]:
    assert s[i] == "["
    i += 1
    out: list[Any] = []
    while i < len(s):
        i = _skip_ws(s, i)
        if i < len(s) and s[i] == "]":
            return out, i + 1
        if i < len(s) and s[i] == ",":
            i += 1
            continue
        # list items may be key=value (frame={...} shown as frame={...}) or values
        if i < len(s) and (s[i].isalpha() or s[i] == "_"):
            j = i
            while j < len(s) and (s[j].isalnum() or s[j] in "_-"):
                j += 1
            ident = s[i:j]
            k = _skip_ws(s, j)
            if k < len(s) and s[k] == "=":
                val, i = _parse_value(s, k + 1)
                out.append({ident: val} if not isinstance(val, dict) else {**({ident: val} if ident not in val else val), **(val if ident in val else {ident: val})})
                # Prefer a dict with the ident as a wrapper only when needed.
                # stack=[frame={...}, frame={...}] -> list of {"frame": {...}}
                out[-1] = {ident: val}
                continue
        val, i = _parse_value(s, i)
        out.append(val)
    return out, i


def parse_mi_record(line: str) -> dict[str, Any] | None:
    raw = line.strip()
    if not raw:
        return None
    if raw == "(gdb)" or raw.startswith("(gdb)"):
        return {"kind": "prompt"}
    i = 0
    while i < len(raw) and raw[i].isdigit():
        i += 1
    token = raw[:i] if i else None
    if i >= len(raw):
        return None
    typ = raw[i]
    rest = raw[i + 1 :]
    if typ not in "^*+=~@&":
        return None
    rec: dict[str, Any] = {"kind": typ, "token": token, "raw": raw}
    if typ in "~@&":
        val, _ = _parse_cstring('"' + rest.lstrip('"') if not rest.startswith('"') else rest, 0) if rest.startswith('"') else (rest, 0)
        if rest.startswith('"'):
            val, _ = _parse_cstring(rest, 0)
        rec["text"] = val if isinstance(val, str) else rest
        return rec
    # result or async: optional class, then comma results
    if typ in "^*+=":
        if "," in rest:
            cls, payload = rest.split(",", 1)
            rec["cls"] = cls
            rec["results"] = parse_mi_results(payload)
        else:
            rec["cls"] = rest
            rec["results"] = {}
        return rec
    return rec


def _unwrap_frames(stack: Any) -> list[dict[str, Any]]:
    frames: list[dict[str, Any]] = []
    if isinstance(stack, dict) and "frame" in stack:
        stack = stack["frame"]
        if isinstance(stack, dict):
            return [stack]
        if isinstance(stack, list):
            return [f for f in stack if isinstance(f, dict)]
    if isinstance(stack, list):
        for item in stack:
            if isinstance(item, dict) and "frame" in item and isinstance(item["frame"], dict):
                frames.append(item["frame"])
            elif isinstance(item, dict) and "func" in item:
                frames.append(item)
    return frames


def _parse_exit_code(raw: str | None) -> int | None:
    if raw is None or raw == "":
        return None
    text = str(raw).strip()
    try:
        # GDB MI documents exit-code as octal (e.g. "03", "012").
        if text.startswith("0") and text != "0" and all(c in "01234567" for c in text):
            return int(text, 8)
        return int(text, 10)
    except ValueError:
        return None


def parse_gdb_value(text: str) -> Any:
    """Best-effort decode of a GDB ``value=`` string (C literals, arrays)."""
    s = text.strip()
    if s == "void":
        return None
    if _INT.match(s):
        return int(s)
    if _HEX.match(s):
        return s
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        try:
            return bytes(s, "utf-8").decode("unicode_escape")[1:-1]
        except Exception:  # noqa: BLE001
            return s[1:-1]
    if s.startswith("{") and s.endswith("}"):
        inner = s[1:-1].strip()
        if not inner:
            return []
        # array of values: 1, 2, 3  or  {1, 2}, {3, 4}
        items: list[Any] = []
        buf = ""
        depth = 0
        in_str = False
        escape = False
        for ch in inner:
            if in_str:
                buf += ch
                if escape:
                    escape = False
                elif ch == "\\":
                    escape = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
                buf += ch
                continue
            if ch == "{":
                depth += 1
                buf += ch
                continue
            if ch == "}":
                depth -= 1
                buf += ch
                continue
            if ch == "," and depth == 0:
                items.append(parse_gdb_value(buf.strip()))
                buf = ""
                continue
            buf += ch
        if buf.strip():
            items.append(parse_gdb_value(buf.strip()))
        # struct: a = 1, b = 2
        if items and all(isinstance(x, str) and "=" in x for x in items):
            return {part.split("=", 1)[0].strip(): parse_gdb_value(part.split("=", 1)[1].strip()) for part in (str(x) if not isinstance(x, str) else x for x in items)}
        return items
    return s


def enc_value(v: Any) -> dict[str, Any]:
    if v is None:
        return {"t": "none"}
    if isinstance(v, bool):
        return {"t": "bool", "v": v}
    if isinstance(v, int):
        return {"t": "int", "v": v}
    if isinstance(v, float):
        return {"t": "float", "v": v}
    if isinstance(v, list):
        items = [enc_value(x) for x in v[:MAX_ITEMS]]
        snap: dict[str, Any] = {"kind": "list", "items": items, "len": len(v)}
        if len(v) > MAX_ITEMS:
            snap["trunc"] = True
        return {"t": "ref", "oid": -1, "snap": snap}  # oid filled by caller if needed
    if isinstance(v, str) and _HEX.match(v):
        return {"t": "ptr", "v": v}
    if isinstance(v, str):
        return {"t": "str", "v": v[:200]}
    return {"t": "str", "v": str(v)[:200]}


def _fn_stem(func: str | None) -> str:
    if not func:
        return "<unknown>"
    name = func.strip()
    if "(" in name:
        name = name.split("(", 1)[0].strip()
    # C++ qualified, then C# Program.Add
    if "::" in name:
        name = name.rsplit("::", 1)[-1]
    elif "." in name:
        name = name.rsplit(".", 1)[-1]
    return name or "<unknown>"


def is_user_frame(frame: dict[str, Any], user_files: set[str]) -> bool:
    full = (frame.get("fullname") or frame.get("file") or "") or ""
    if not full:
        return False
    full_n = str(Path(full).resolve()) if Path(full).exists() else full.replace("\\", "/")
    for uf in user_files:
        if full_n == uf or full.replace("\\", "/").endswith(Path(uf).name) and Path(uf).name in full.replace("\\", "/"):
            # Compare resolved / normalized
            if _norm_path(full) == _norm_path(uf) or _norm_path(full).endswith("/" + Path(uf).name):
                # last clause is too loose for stdio.h vs file named similarly; require basename match AND
                # the user file's parent in the path or exact.
                if _norm_path(full) == _norm_path(uf):
                    return True
                # exact resolved
    return _norm_path(full) in {_norm_path(u) for u in user_files}


def _norm_path(p: str) -> str:
    try:
        return str(Path(p).resolve()).replace("\\", "/").lower()
    except (OSError, RuntimeError):
        return p.replace("\\", "/").lower()


@dataclass
class GdbSession:
    gdb: str
    binary: Path
    args: list[str] = field(default_factory=list)
    launch: list[str] | None = None
    proc: subprocess.Popen[bytes] | None = None
    _q: queue.Queue[bytes | None] = field(default_factory=queue.Queue, repr=False)
    _acc: bytes = b""
    _token: int = 0
    inferior_out: list[str] = field(default_factory=list)
    env: dict[str, str] | None = None

    def start(self) -> None:
        argv = self.launch or [self.gdb, "--interpreter=mi", "--nx", "-q", str(self.binary)]
        self.proc = subprocess.Popen(
            argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
            env=self.env,
        )
        threading.Thread(target=self._reader, daemon=True).start()
        self._wait_prompt(timeout=8)

    def _reader(self) -> None:
        assert self.proc is not None and self.proc.stdout is not None
        while True:
            chunk = self.proc.stdout.read(1)
            if not chunk:
                self._q.put(None)
                break
            self._q.put(chunk)

    def _collect(self, timeout: float, pred) -> str:
        end = time.time() + timeout
        start = len(self._acc)
        while time.time() < end:
            rem = max(0.01, end - time.time())
            try:
                item = self._q.get(timeout=rem)
            except queue.Empty:
                continue
            if item is None:
                break
            self._acc += item
            if pred(self._acc[start:]):
                break
        return self._acc[start:].decode("utf-8", "replace")

    def _wait_prompt(self, timeout: float = 5.0) -> str:
        def pred(b: bytes) -> bool:
            return b.endswith(b"(gdb) \n") or b.endswith(b"(gdb)\n") or b.endswith(b"(gdb) \r\n") or b.endswith(b"(gdb)\r\n")
        return self._collect(timeout, pred)

    def cmd(self, command: str, *, running: bool = False, timeout: float = 8.0) -> list[dict[str, Any]]:
        """Send an MI command. If ``running``, wait for *stopped or ^error after the prompt."""
        assert self.proc is not None and self.proc.stdin is not None
        self._token += 1
        token = str(self._token)
        line = f"{token}{command}\n"
        self.proc.stdin.write(line.encode("utf-8"))
        self.proc.stdin.flush()
        blob = self._wait_prompt(timeout=timeout)
        recs, leftover = self._split(blob)
        # ^running is often followed by a prompt, then *stopped arrives after it.
        if running and not _has_stop_or_error(recs):
            more = self._wait_prompt(timeout=timeout)
            recs2, leftover2 = self._split(more)
            recs.extend(recs2)
            leftover.extend(leftover2)
        self._emit_inferior(recs, leftover)
        return recs

    def cli(self, command: str, *, running: bool = False, timeout: float = 8.0) -> list[dict[str, Any]]:
        """Send a GDB CLI command (needed on GDB 7.6, which lacks some MI catch commands)."""
        assert self.proc is not None and self.proc.stdin is not None
        self.proc.stdin.write((command + "\n").encode("utf-8"))
        self.proc.stdin.flush()
        blob = self._wait_prompt(timeout=timeout)
        recs, leftover = self._split(blob)
        if running and not _has_stop_or_error(recs):
            more = self._wait_prompt(timeout=timeout)
            recs2, leftover2 = self._split(more)
            recs.extend(recs2)
            leftover.extend(leftover2)
        self._emit_inferior(recs, leftover)
        return recs

    def _split(self, blob: str) -> tuple[list[dict[str, Any]], list[str]]:
        recs: list[dict[str, Any]] = []
        leftover: list[str] = []
        for line in blob.splitlines():
            s = line.rstrip("\r")
            if not s:
                continue
            if _MI_LINE.match(s):
                rec = parse_mi_record(s)
                if rec:
                    recs.append(rec)
                else:
                    leftover.append(s)
            else:
                leftover.append(s)
        return recs, leftover

    def _emit_inferior(self, recs: list[dict[str, Any]], leftover: list[str]) -> None:
        for rec in recs:
            if rec.get("kind") == "@":
                text = rec.get("text") or ""
                if text:
                    sys.stdout.write(text)
                    sys.stdout.flush()
                    self.inferior_out.append(text)
            if rec.get("kind") == "=" and rec.get("cls") == "message":
                text = str((rec.get("results") or {}).get("text") or "")
                if text and not _debugger_note(text):
                    # netcoredbg emits C# Console output as =message
                    sys.stdout.write(text)
                    sys.stdout.flush()
                    self.inferior_out.append(text)
        for s in leftover:
            text = program_text(s)
            if not text:
                continue
            sys.stdout.write(text)
            sys.stdout.flush()
            self.inferior_out.append(text)

    def close(self) -> None:
        if self.proc is None:
            return
        try:
            if self.proc.stdin:
                try:
                    self.proc.stdin.write(b"-gdb-exit\n")
                    self.proc.stdin.flush()
                except OSError:
                    pass
            self.proc.kill()
        except OSError:
            pass
        try:
            self.proc.wait(timeout=2)
        except Exception:  # noqa: BLE001
            pass


def _has_stop_or_error(recs: list[dict[str, Any]]) -> bool:
    for r in recs:
        if r.get("kind") == "^" and r.get("cls") == "error":
            return True
        if r.get("kind") == "*" and (r.get("cls") == "stopped" or str(r.get("cls") or "").startswith("stopped")):
            return True
    return False


def last_stop(recs: list[dict[str, Any]]) -> dict[str, Any] | None:
    stops = [r for r in recs if r.get("kind") == "*" and (r.get("cls") == "stopped" or str(r.get("cls") or "").startswith("stopped"))]
    return stops[-1] if stops else None


def last_error(recs: list[dict[str, Any]]) -> str | None:
    for r in recs:
        if r.get("kind") == "^" and r.get("cls") == "error":
            msg = (r.get("results") or {}).get("msg")
            return str(msg) if msg is not None else "error"
    return None


def session_result(outcome: str, exit_code: int, events: list[dict[str, Any]]) -> tuple[str, bool]:
    """A debugger error is not a successful recording.

    The C adapter's ``gap{reason: unsupported}`` documents a language limit and
    stays complete. A truncated recording or a ``gdb_error`` / ``tracer_error``
    diagnostic does not.
    """
    truncated = any(e.get("k") == "gap" and e.get("reason") == "truncated" for e in events)
    debugger_failed = any(
        e.get("k") == "diag" and e.get("level") == "error" and e.get("code") in {"gdb_error", "tracer_error"}
        for e in events
    )
    if debugger_failed and outcome == "return" and not exit_code:
        outcome = "tracer_error"
    return outcome, not truncated and not debugger_failed


def _stop_reason(stop: dict[str, Any] | None) -> str:
    if not stop:
        return ""
    return str((stop.get("results") or {}).get("reason") or "")


def _stop_frame(stop: dict[str, Any] | None) -> dict[str, Any]:
    if not stop:
        return {}
    fr = (stop.get("results") or {}).get("frame") or {}
    return fr if isinstance(fr, dict) else {}


def _exit_from(recs: list[dict[str, Any]]) -> int | None:
    # thread-group-exited has exit-code; *stopped reason=exited-normally / exited
    for r in recs:
        if r.get("kind") == "=" and r.get("cls") == "thread-group-exited":
            code = _parse_exit_code((r.get("results") or {}).get("exit-code"))
            if code is not None:
                return code
            return 0
        if r.get("kind") == "*" and r.get("cls") == "stopped":
            results = r.get("results") or {}
            reason = str(results.get("reason") or "")
            if reason == "exited-normally":
                return 0
            if reason == "exited":
                code = _parse_exit_code(results.get("exit-code"))
                if code is not None:
                    return code
            if reason == "exited-signalled":
                return 1
    return None



def rust_fn_end_lines(src: str) -> dict[str, int]:
    """Map each `fn name` in *src* to the line of its closing brace."""
    fn_re = re.compile(r"\bfn\s+([A-Za-z_][A-Za-z0-9_]*)")
    ends: dict[str, int] = {}
    n = len(src)
    idx = 0
    while True:
        m = fn_re.search(src, idx)
        if not m:
            break
        name = m.group(1)
        brace = src.find("{", m.end())
        if brace < 0:
            break
        depth = 0
        j = brace
        while j < n:
            ch = src[j]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    ends[name] = src.count("\n", 0, j) + 1
                    break
            elif ch == '"':
                j += 1
                while j < n:
                    if src[j] == "\\":
                        j += 2
                        continue
                    if src[j] == '"':
                        break
                    j += 1
            elif ch == "'":
                # skip a char or lifetime; lifetimes are 'a not quotes
                j += 1
                continue
            j += 1
        idx = j if j > m.end() else m.end() + 1
    return ends


_SLICE_LIST = re.compile(
    r"\[(\s*-?\d+(?:\s*,\s*-?\d+)*\s*)\]\s*$"
)


def parse_rust_list(raw: str) -> list[int] | None:
    """Extract a pretty-printed integer slice/array tail such as `&mut [i32] [4, 1, 3, 2]`."""
    compact = " ".join(raw.split())
    m = _SLICE_LIST.search(compact)
    if not m:
        return None
    # Require a rust type cue so a random `[0]` in a struct dump is ignored.
    if not any(tok in compact for tok in ("[", "Vec", "i32", "i64", "isize", "usize", "array")):
        return None
    if "alloc::vec::Vec" in compact and "[" not in compact.split("Vec", 1)[-1]:
        return None
    inner = m.group(1).strip()
    if not inner:
        return []
    try:
        return [int(x.strip()) for x in inner.split(",")]
    except ValueError:
        return None


def trace_native(
    *,
    gdb: str,
    binary: Path,
    source: Path,
    argv: list[str],
    out: Path,
    lang: str,
    adapter: str,
    runtime: str,
    catch_exceptions: bool,
    std: str,
    entry: str = "main",
    exception_kind: str | None = None,
    env: dict[str, str] | None = None,
    stdin_path: Path | None = None,
) -> int:
    """Trace ``binary`` compiled from ``source``. Returns the program exit status."""
    src_text = source.read_text(encoding="utf-8", errors="replace")
    user_files = {_norm_path(str(source.resolve()))}
    log = EventLog()
    caps = ["frames", "lines", "var.set", "obj.mut:reconstructed"]
    if exception_kind is None and catch_exceptions:
        exception_kind = "cpp"
    if catch_exceptions or exception_kind:
        caps.append("exceptions")
    log.add("session", "observed", {
        "schema": "algoverse.ir",
        "version": "1.0",
        "session": str(uuid.uuid4()),
        "created": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
        "producer": {
            "lang": lang,
            "runtime": runtime,
            "adapter": adapter,
            "adapter_version": "0.2.0",
            "backend": "gdb-mi",
            "capabilities": caps,
            "std": std,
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
        "lang": lang,
        "text": src_text,
    })
    log.add("checkpoint", "reconstructed", {"objects": [], "lanes": []})
    log.add("lane.start", "observed", {"lane": 0, "kind": "main", "name": "main"})

    src_lines = src_text.splitlines()
    rust_ends = rust_fn_end_lines(src_text) if lang == "rust" else {}
    sess = GdbSession(gdb=gdb, binary=binary, args=argv)
    outcome = "return"
    exit_code = 0
    uncaught = False
    frames_open: dict[str, int] = {}
    pending_return: dict[str, Any] = {}
    try:
        sess.start()
        sess.cmd("-gdb-set confirm off")
        sess.cmd("-gdb-set pagination off")
        # A shell wrapper (the Windows default) can exit before the inferior
        # exists; the next step then fails with "The program is not being run."
        sess.cmd("-gdb-set startup-with-shell off")
        sess.cmd("-gdb-set new-console off")
        # Older GDB ignores unknown set commands with an error; that is fine.
        sess.cmd("-gdb-set print elements 200")
        sess.cmd("-gdb-set print repeats 0")
        if env:
            for k, v in env.items():
                sess.cli(f"set environment {k}={v}")
        if argv:
            # Spaces in args are rare in our fixtures; quote each.
            quoted = " ".join(_mi_quote(a) for a in argv)
            sess.cmd(f"-exec-arguments {quoted}")
        if exception_kind == "cpp":
            # GDB 16 accepts -catch-throw; MinGW GDB 7.6.1 does not
            # ("Undefined MI command") but the CLI form works.
            for mi, cli in (("-catch-throw", "catch throw"), ("-catch-catch", "catch catch")):
                recs = sess.cmd(mi)
                err = last_error(recs) or ""
                if err or any("Undefined MI command" in (r.get("raw") or "") for r in recs):
                    sess.cli(cli)
        elif exception_kind == "rust":
            # Rust panics do not hit GDB's C++ catchpoints. Generic symbols
            # such as begin_panic<&str> often fail as an MI insert
            # ("Function not defined") but work as quoted CLI breaks or
            # rbreak. catch_unwind::do_catch is the rustc 1.100 name;
            # try::do_catch is the 1.85 name.
            for cli in (
                "break 'std::panicking::begin_panic'",
                "break 'std::panicking::begin_panic<&str>'",
                "break std::panicking::begin_panic_handler",
                "rbreak ^std::panicking::begin_panic<",
                "rbreak catch_unwind::do_catch",
                "rbreak try::do_catch",
            ):
                sess.cli(cli)
        recs = sess.cmd(f"-break-insert {_mi_quote(entry)}")
        if last_error(recs):
            # Fall back to an unquoted insert or the C ABI main.
            recs = sess.cmd(f"-break-insert {entry}")
            if last_error(recs) and entry != "main":
                sess.cmd("-break-insert main")
        if stdin_path is not None:
            redirected = str(stdin_path.resolve()).replace("\\", "/").replace('"', "")
            sess.cli("set startup-with-shell on")
            recs = sess.cli(f'run < "{redirected}"', running=True, timeout=15)
        else:
            recs = sess.cmd("-exec-run", running=True, timeout=15)
        code = _exit_from(recs)
        exited_immediately = False
        gdb_failed = False
        gdb_detail = ""
        if code is not None and _stop_reason(last_stop(recs)).startswith("exited"):
            exit_code = code
            exited_immediately = True
            recs = []
        elif not last_stop(recs):
            err = last_error(recs)
            gdb_failed = True
            gdb_detail = err or "inferior produced no stop after run"
            log.add("diag", "observed", {
                "level": "error",
                "code": "gdb_error",
                "message": gdb_detail,
                "component": "adapter",
                "data": {"category": "runtime", "certainty": "confirmed"},
            })
        frames_open: dict[str, int] = {}  # key -> fr
        next_fr = 1
        last_user_stack: list[str] = []
        last_line_at: dict[int, int] = {}
        objects: dict[str, dict[str, Any]] = {}  # key -> {oid, items}
        next_oid = 1
        pending_return: dict[str, Any] = {}
        raised = False
        handled = False

        def user_stack(frames: list[dict[str, Any]]) -> list[dict[str, Any]]:
            return [f for f in frames if is_user_frame(f, user_files)]

        def frame_key(fr: dict[str, Any]) -> str:
            return f"{_fn_stem(fr.get('func'))}"

        def loc_of(fr: dict[str, Any]) -> dict[str, int]:
            try:
                line = int(fr.get("line") or 0)
            except (TypeError, ValueError):
                line = 0
            return {"f": 1, "l": line} if line else {"f": 1}

        def source_line(fr: dict[str, Any]) -> str:
            try:
                line = int(fr.get("line") or 0)
            except (TypeError, ValueError):
                return ""
            if 1 <= line <= len(src_lines):
                return src_lines[line - 1]
            return ""

        def list_vars() -> list[dict[str, Any]]:
            r = sess.cmd("-stack-list-variables --all-values")
            for rec in r:
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    variables = (rec.get("results") or {}).get("variables") or []
                    if isinstance(variables, list):
                        out = []
                        for item in variables:
                            if isinstance(item, dict):
                                # item may be {name, value, arg} or wrapped
                                if "name" in item:
                                    out.append(item)
                            elif isinstance(item, dict):
                                out.append(item)
                        return out
            return []

        def list_frames() -> list[dict[str, Any]]:
            r = sess.cmd("-stack-list-frames")
            for rec in r:
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    return _unwrap_frames((rec.get("results") or {}).get("stack"))
            return []

        def evaluate(expr: str) -> str | None:
            r = sess.cmd(f"-data-evaluate-expression {_mi_quote(expr)}")
            for rec in r:
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    val = (rec.get("results") or {}).get("value")
                    return None if val is None else str(val)
            return None

        def snapshot_arrays(fr_id: int, variables: list[dict[str, Any]], loc: dict[str, int]) -> None:
            nonlocal next_oid
            ints: dict[str, int] = {}
            arrays: list[tuple[str, list[Any]]] = []
            ptrs: list[tuple[str, str]] = []
            for item in variables:
                name = str(item.get("name") or "")
                raw = str(item.get("value") or "")
                if not name or name.startswith("__"):
                    continue
                if lang == "rust":
                    rust_items = parse_rust_list(raw)
                    if rust_items is None and ("alloc::vec::Vec" in raw or "RawVec" in raw):
                        rust_items = _rust_vec_items(sess, evaluate, name)
                    if rust_items is None and ("data_ptr" in raw or "&mut [" in raw or raw.strip().startswith("&[")):
                        rust_items = _rust_slice_items(sess, evaluate, name)
                    if rust_items is not None:
                        arrays.append((name, rust_items))
                        continue
                parsed = parse_gdb_value(raw)
                if isinstance(parsed, int):
                    ints[name] = parsed
                elif isinstance(parsed, list):
                    arrays.append((name, parsed))
                elif isinstance(parsed, str) and _HEX.match(parsed):
                    ptrs.append((name, parsed))
            # Pointer + nearby length: *name@count
            for name, _ptr in ptrs:
                count = None
                for cand in ("n", "len", "length", "size", "count", "N"):
                    if cand in ints and ints[cand] > 0:
                        count = min(ints[cand], MAX_ITEMS)
                        break
                if count is None:
                    continue
                raw = evaluate(f"*{name}@{count}")
                if raw:
                    parsed = parse_gdb_value(raw)
                    if isinstance(parsed, list):
                        arrays.append((name, parsed))
            for name, items in arrays:
                # Drop trailing uninitialized noise only when the fixture used a large fixed buffer?
                # Keep the values gdb reported; visual uses exact-size arrays.
                key = f"{fr_id}:{name}"
                items_enc = [enc_value(x) for x in items[:MAX_ITEMS]]
                if key not in objects:
                    oid = next_oid
                    next_oid += 1
                    objects[key] = {"oid": oid, "items": items}
                    log.add("obj.new", "reconstructed", {
                        "lane": 0,
                        "fr": fr_id,
                        "loc": loc,
                        "oid": oid,
                        "gen": 1,
                        "type": {"name": "array", "kind": "list"},
                        "snap": {"kind": "list", "items": items_enc, "len": len(items), **({"trunc": True} if len(items) > MAX_ITEMS else {})},
                    })
                else:
                    old = objects[key]["items"]
                    oid = objects[key]["oid"]
                    if old != items:
                        # emit per-index sets
                        n = max(len(old), len(items))
                        for i in range(min(n, MAX_ITEMS)):
                            ov = old[i] if i < len(old) else None
                            nv = items[i] if i < len(items) else None
                            if ov != nv:
                                rec: dict[str, Any] = {
                                    "lane": 0,
                                    "fr": fr_id,
                                    "loc": loc,
                                    "oid": oid,
                                    "op": "set",
                                    "path": [i],
                                    "v": enc_value(nv),
                                }
                                if ov is not None:
                                    rec["old"] = enc_value(ov)
                                log.add("obj.mut", "reconstructed", rec)
                        if len(items) > len(old):
                            # treat growth as appends of the new tail already covered by set
                            pass
                        objects[key]["items"] = items
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0,
                            "fr": fr_id,
                            "loc": loc,
                            "oid": oid,
                            "op": "snapshot",
                            "snap": {"kind": "list", "items": items_enc, "len": len(items)},
                        })

        def sync_frames(frames: list[dict[str, Any]], stop: dict[str, Any] | None) -> list[dict[str, Any]]:
            nonlocal next_fr
            users = user_stack(frames)
            keys = [frame_key(f) for f in users]
            # exits: suffix of last_user_stack no longer present as prefix? Compare sequences.
            # Use stack from leaf to root (level 0 is top). keys[0] is top.
            # Enter when the stack of names grows at the top or a new top appears.
            prev = last_user_stack
            # Find common suffix (roots)
            # stacks are stored top-first.
            # Simpler: if prev and keys don't share the same deepest frames,
            # pop until prefix-from-root matches.
            prev_root = list(reversed(prev))
            new_root = list(reversed(keys))
            common = 0
            while common < len(prev_root) and common < len(new_root) and prev_root[common] == new_root[common]:
                common += 1
            # pop exited
            exiting = list(reversed(prev_root[common:]))
            for name in exiting:
                fr_id = frames_open.pop(name, None)
                if fr_id is None:
                    continue
                ret = pending_return.pop(name, None)
                payload: dict[str, Any] = {"lane": 0, "fr": fr_id, "how": "return"}
                if ret is not None:
                    payload["v"] = enc_value(ret)
                log.add("frame.exit", "observed", payload)
            # push entered
            entering = new_root[common:]
            for name in entering:
                # find frame dict
                fr = next((f for f in users if frame_key(f) == name), {})
                fr_id = next_fr
                next_fr += 1
                frames_open[name] = fr_id
                args = []
                # args from the frame record if present
                raw_args = fr.get("args") if isinstance(fr, dict) else None
                if isinstance(raw_args, list):
                    for a in raw_args:
                        if isinstance(a, dict) and a.get("name"):
                            args.append({"name": a["name"], "v": enc_value(parse_gdb_value(str(a.get("value") or "")))})
                log.add("frame.enter", "observed", {
                    "lane": 0,
                    "fr": fr_id,
                    "fn": {"name": name, "qualname": name, "fid": 1, "line": int(fr.get("line") or 0) or 1},
                    "args": args,
                    "loc": loc_of(fr),
                })
            last_user_stack[:] = keys
            return users

        steps = 0
        current = recs
        while steps < MAX_STEPS and not gdb_failed and not exited_immediately:
            stop = last_stop(current)
            reason = _stop_reason(stop)
            results = (stop.get("results") or {}) if stop else {}
            if reason in {"exited-normally", "exited", "exited-signalled"} or _exit_from(current) is not None:
                maybe = _exit_from(current)
                if maybe is not None:
                    exit_code = maybe
                if reason == "exited-signalled":
                    uncaught = True
                    exit_code = exit_code or 1
                break
            if last_error(current) and not stop:
                # finish in outermost frame, etc. — try continue once
                msg = last_error(current) or ""
                if "outermost" in msg.lower() or "not meaningful" in msg.lower():
                    current = sess.cmd("-exec-continue", running=True, timeout=15)
                    continue
                log.add("diag", "observed", {
                    "level": "error",
                    "code": "gdb_error",
                    "message": msg,
                    "component": "adapter",
                    "data": {"category": "runtime", "certainty": "confirmed"},
                })
                gdb_failed = True
                break

            # Return value of a just-finished function
            if reason == "function-finished":
                rv = results.get("return-value")
                # The finished function is the one that left; infer from previous top.
                # Ignore library return values (Rust fmt structs, etc.) that land
                # while a user caller is still the top user frame.
                if last_user_stack and rv is not None:
                    finished = last_user_stack[0]
                    parsed = parse_gdb_value(str(rv))
                    if isinstance(parsed, (int, float, bool)) or parsed is None:
                        pending_return[finished] = parsed

            # C++ exception catchpoints
            if exception_kind == "cpp":
                # catch-type may be in results or in bkpt; also func __cxa_throw
                if "exception" in json.dumps(results).lower() or str(results.get("reason") or "") == "breakpoint-hit":
                    frame = _stop_frame(stop)
                    func = _fn_stem(frame.get("func"))
                    # also scan raw
                    raw_join = json.dumps(results)
                    if "exception throw" in raw_join or func in {"__cxa_throw", "__cxa_rethrow"} or "catch-type" in raw_join and "throw" in raw_join:
                        if not raised:
                            exc = {"t": "obj", "type": {"name": "exception", "kind": "exception"}, "msg": "throw"}
                            log.add("exc.raise", "observed", {"lane": 0, "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0, "loc": loc_of(frame) if is_user_frame(frame, user_files) else {"f": 1}, "exc": exc})
                            raised = True
                    if "exception caught" in raw_join or func in {"__cxa_begin_catch"} or "catch-type" in raw_join and "catch" in raw_join:
                        if not handled:
                            log.add("exc.handled", "observed", {"lane": 0, "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0, "loc": loc_of(frame) if is_user_frame(frame, user_files) else {"f": 1}})
                            handled = True
            elif exception_kind == "rust":
                frame = _stop_frame(stop)
                func = str(frame.get("func") or "")
                if "begin_panic" in func and not raised:
                    exc = {"t": "obj", "type": {"name": "panic", "kind": "exception"}, "msg": "panic"}
                    loc = loc_of(frame) if is_user_frame(frame, user_files) else {"f": 1}
                    frames_now = list_frames()
                    for fr in frames_now:
                        if is_user_frame(fr, user_files):
                            loc = loc_of(fr)
                            break
                    log.add("exc.raise", "observed", {
                        "lane": 0,
                        "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0,
                        "loc": loc,
                        "exc": exc,
                    })
                    raised = True
                if ("try::do_catch" in func or "catch_unwind::do_catch" in func or "do_catch" in func) and not handled:
                    if not raised:
                        # The panic entry may have been skipped by the
                        # unwinder; the landing pad is still a real stop.
                        log.add("exc.raise", "observed", {
                            "lane": 0,
                            "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0,
                            "loc": {"f": 1},
                            "exc": {"t": "obj", "type": {"name": "panic", "kind": "exception"}, "msg": "panic"},
                        })
                        raised = True
                    log.add("exc.handled", "observed", {
                        "lane": 0,
                        "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0,
                        "loc": {"f": 1},
                    })
                    handled = True

            if reason == "signal-received":
                # Observed OS signal, not a language exception. Do not invent exc.raise
                # for C; continue so a handler (if any) can run.
                current = sess.cmd("-exec-continue", running=True, timeout=15)
                steps += 1
                continue

            frames = list_frames()
            if not frames:
                frame = _stop_frame(stop)
                if frame:
                    frames = [frame]
            users = sync_frames(frames, stop)
            top_user = users[0] if users else None
            current_frame = frames[0] if frames else _stop_frame(stop)
            in_user = bool(current_frame and is_user_frame(current_frame, user_files))

            if in_user and top_user:
                fr_id = frames_open.get(frame_key(top_user), 0)
                loc = loc_of(top_user)
                line_no = loc.get("l")
                if line_no and last_line_at.get(fr_id) != line_no:
                    log.add("line", "observed", {"lane": 0, "fr": fr_id, "loc": loc})
                    last_line_at[fr_id] = line_no
                variables = list_vars()
                # var.set for scalar ints
                for item in variables:
                    name = str(item.get("name") or "")
                    if not name or name.startswith("__") or item.get("arg") in {"1", 1, "true", True}:
                        # still snapshot arrays even if args
                        pass
                snapshot_arrays(fr_id, variables, loc)
                for item in variables:
                    name = str(item.get("name") or "")
                    raw = str(item.get("value") or "")
                    parsed = parse_gdb_value(raw)
                    if name and isinstance(parsed, int) and not str(item.get("arg")) in {"1", "true"}:
                        # skip emitting every step of unchanged? emit var.set always on change only, keep last
                        key = f"var:{fr_id}:{name}"
                        prev = objects.get(key)
                        if prev != parsed:
                            objects[key] = parsed  # type: ignore[assignment]
                            log.add("var.set", "observed", {
                                "lane": 0, "fr": fr_id, "loc": loc, "scope": "local",
                                "name": name, "v": enc_value(parsed),
                            })

            # Decide the next debugger command
            steps += 1
            if in_user and top_user is not None:
                text = source_line(top_user).strip()
                is_return = text.startswith("return") or text.startswith("return;")
                if lang == "rust" and not is_return:
                    stem = frame_key(top_user)
                    line_here = loc_of(top_user).get("l")
                    if stem != "main" and line_here and rust_ends.get(stem) == line_here:
                        is_return = True
                # Outermost user frame (typically main): continue through a return
                if is_return and len(users) <= 1:
                    current = sess.cmd("-exec-continue", running=True, timeout=15)
                elif is_return:
                    current = sess.cmd("-exec-finish", running=True, timeout=15)
                else:
                    current = sess.cmd("-exec-step", running=True, timeout=15)
            else:
                # Library / trampoline: step out, or continue if finish is meaningless.
                current = sess.cmd("-exec-finish", running=True, timeout=15)
                if last_error(current) and not last_stop(current):
                    current = sess.cmd("-exec-continue", running=True, timeout=15)
        else:
            log.add("gap", "observed", {
                "lane": 0,
                "reason": "truncated",
                "scope": "events",
                "detail": f"stopped after {MAX_STEPS} debugger steps",
            })
            sess.cmd("-exec-continue", running=True, timeout=15)

        if not catch_exceptions and exception_kind is None and lang == "c":
            log.add("gap", "observed", {
                "lane": 0,
                "reason": "unsupported",
                "scope": "events",
                "detail": "C has no language exceptions; this adapter does not invent them.",
            })
    except Exception as exc:  # noqa: BLE001
        log.add("diag", "observed", {
            "level": "error",
            "code": "tracer_error",
            "message": str(exc),
            "component": "adapter",
            "data": {"category": "runtime", "certainty": "confirmed"},
        })
        exit_code = exit_code or 1
    finally:
        try:
            sess.close()
        except Exception:  # noqa: BLE001
            pass

    # Close any still-open user frames
    for name, fr_id in reversed(list(frames_open.items())):
        ret = pending_return.get(name)
        payload = {"lane": 0, "fr": fr_id, "how": "return"}
        if ret is not None:
            payload["v"] = enc_value(ret)
        log.add("frame.exit", "observed", payload)

    log.add("lane.end", "observed", {"lane": 0})
    if uncaught:
        outcome = "exception"
    elif exit_code != 0:
        outcome = "exit"
    # The C exception gap is a documented language limitation, not a truncated recording.
    outcome, complete = session_result(outcome, exit_code, log.events)
    log.add("session.end", "observed", {
        "outcome": outcome,
        "complete": complete,
        "events": len(log.events) + 1,
        "dropped": 0,
        "exit_code": exit_code,
    })
    log.save(out)
    return int(exit_code)





def _eval_int(evaluate, expr: str) -> int | None:
    raw = evaluate(expr)
    if raw is None:
        return None
    text = str(raw).strip().replace(",", " ")
    for tok in text.split():
        try:
            if tok.startswith("0x"):
                return int(tok, 16)
            return int(tok)
        except ValueError:
            continue
    return None


def _rust_vec_items(sess: GdbSession, evaluate, name: str) -> list[Any] | None:
    length = _eval_int(evaluate, f"{name}.len")
    if length is None or length < 0:
        return None
    if length == 0:
        return []
    count = min(int(length), MAX_ITEMS)
    ptr_exprs = (
        f"{name}.buf.inner.ptr.pointer",  # rustc 1.100 RawVecInner / NonNull
        f"{name}.buf.inner.ptr.pointer.pointer",  # rustc 1.85 Unique<NonNull>
        f"{name}.buf.ptr.pointer.pointer",
        f"{name}.buf.ptr.pointer",
    )
    for expr in ptr_exprs:
        raw = evaluate(expr)
        if not raw:
            continue
        ptr = None
        for tok in str(raw).replace(",", " ").split():
            if tok.startswith("0x"):
                ptr = tok
                break
        if not ptr:
            continue
        sess.cli("set language c")
        try:
            dumped = evaluate(f"*(int *){ptr}@{count}")
        finally:
            sess.cli("set language auto")
        if not dumped:
            continue
        parsed = parse_gdb_value(dumped)
        if isinstance(parsed, list) and len(parsed) == count:
            return parsed
    return None


def _rust_slice_items(sess: GdbSession, evaluate, name: str) -> list[Any] | None:
    length = _eval_int(evaluate, f"{name}.length") or _eval_int(evaluate, f"{name}.len")
    if length is None or length < 0:
        return None
    if length == 0:
        return []
    count = min(int(length), MAX_ITEMS)
    raw_ptr = evaluate(f"{name}.data_ptr") or evaluate(f"{name}.ptr")
    if not raw_ptr:
        return None
    ptr = None
    for tok in str(raw_ptr).replace(",", " ").split():
        if tok.startswith("0x"):
            ptr = tok
            break
    if not ptr:
        return None
    sess.cli("set language c")
    try:
        raw = evaluate(f"*(int *){ptr}@{count}")
    finally:
        sess.cli("set language auto")
    if not raw:
        return None
    parsed = parse_gdb_value(raw)
    if isinstance(parsed, list):
        return parsed
    return None


def _mi_quote(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
