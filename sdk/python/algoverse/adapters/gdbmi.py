"""Shared GDB/MI tracer for the C and C++ IR v1 adapters.

This is real debugger tracing: the program is compiled with debug symbols
and stepped under GDB's machine interface. It is not a source-level fake.
The client is written against GDB 7.6+ (laptop MinGW is 7.6.1) and GDB 16.
"""
from __future__ import annotations

import ctypes
import hashlib
import json
import os
import queue
import re
import subprocess
import sys
import tempfile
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


# A name that a source line actually stores into. Comparisons (==, !=) do not count.
_WRITTEN = re.compile(
    r"(?:\+\+|--|>>)\s*([A-Za-z_]\w*)"
    r"|([A-Za-z_]\w*)\s*(?:\+\+|--|(?:[+\-*/%&|^]|<<|>>)?=(?!=))"
    r"|(?<![&])&([A-Za-z_]\w*)"  # scanf("%d", &n) and other pointer writes
)


def names_written(line: str) -> set[str]:
    """Names a C/C++ line assigns. Used so an unread local is not shown as a value."""
    code = line.split("//", 1)[0]
    found: set[str] = set()
    for groups in _WRITTEN.findall(code):
        name = next((g for g in groups if g), "")
        if name and name not in {"if", "while", "for", "return", "switch"}:
            found.add(name)
    return found


def _private_tty_copy(stdin_path: Path) -> tuple[Path, bytes]:
    """Copy input to a file GDB can use as the program's terminal.

    MinGW GDB 7.6 ignores ``run < file``. ``set inferior-tty`` works, and the
    same handle is both stdin and stdout, so the copy must not be the user's file.
    """
    data = stdin_path.read_bytes()
    fd, name = tempfile.mkstemp(prefix="algoverse-tty-", suffix=".txt")
    os.write(fd, data)
    os.close(fd)
    return Path(name), data


def _gdb_major(gdb: str) -> int:
    """Major version, or a large number when it cannot be read.

    Windows GDB 7.6 ignores ``run < file``. GDB 8 and later perform it.
    """
    try:
        proc = subprocess.run([gdb, "--version"], check=False, capture_output=True, text=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return 99
    match = re.search(r"\b(\d+)\.\d+", (proc.stdout or "") + (proc.stderr or ""))
    return int(match.group(1)) if match else 99


def _emit_tty_stdout(path: Path, prefix: bytes) -> None:
    """Print the bytes the program wrote onto its terminal file.

    On Windows the console rewrites LF as CRLF in that same file, so the
    split is done with carriage returns removed. The user's input file is
    never the terminal file and is left unchanged.
    """
    def _norm(data: bytes) -> bytes:
        return data.replace(b"\r\n", b"\n").replace(b"\r", b"\n")

    # The console handle can still be locked, or can publish the write slightly
    # after GDB reports that the process has exited.
    deadline = time.time() + 1.0
    got = b""
    extra = b""
    while True:
        try:
            got = path.read_bytes()
        except OSError:
            if time.time() >= deadline:
                return
            time.sleep(0.05)
            continue
        body, head = _norm(got), _norm(prefix)
        extra = body[len(head):] if body.startswith(head) else b""
        if extra or not body.startswith(head) or time.time() >= deadline:
            break
        time.sleep(0.05)
    if extra:
        sys.stdout.buffer.write(extra)
        sys.stdout.buffer.flush()


class _WindowsConsoleBridge:
    """Connect a Windows inferior to the terminal GDB itself cannot open.

    This GDB rejects ``set inferior-tty CON`` (error 0x57). A duplex named
    pipe is a tty path it can open, and the same handle is the program's
    stdin and stdout. Keystrokes are read from the real console and program
    output is written back there. The output side peeks instead of blocking
    on a read, because a blocking read on this handle also blocks the write
    of the next keystroke.
    """

    def __init__(self) -> None:
        self.name = rf"\\.\pipe\algoverse-tty-{os.getpid()}-{uuid.uuid4().hex[:8]}"
        self._kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self._handle = self._open()
        self._ready = threading.Event()

    def _open(self) -> int | None:
        kernel = self._kernel
        kernel.CreateNamedPipeW.argtypes = [
            ctypes.c_wchar_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint,
            ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p,
        ]
        kernel.CreateNamedPipeW.restype = ctypes.c_void_p
        handle = kernel.CreateNamedPipeW(self.name, 0x3, 0, 1, 65536, 65536, 0, None)
        if not handle or handle == ctypes.c_void_p(-1).value:
            return None
        return handle

    def start(self) -> str | None:
        if self._handle is None:
            return None
        threading.Thread(target=self._serve, name="algoverse-tty", daemon=True).start()
        return self.name

    def _serve(self) -> None:
        kernel = self._kernel
        kernel.ConnectNamedPipe.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        kernel.ConnectNamedPipe.restype = ctypes.c_int
        ok = kernel.ConnectNamedPipe(self._handle, None)
        if not ok and ctypes.get_last_error() not in (0, 535):
            return
        self._ready.set()
        threading.Thread(target=self._copy_out, name="algoverse-tty-out", daemon=True).start()
        threading.Thread(target=self._copy_in, name="algoverse-tty-in", daemon=True).start()

    def _copy_out(self) -> None:
        kernel = self._kernel
        kernel.PeekNamedPipe.argtypes = [
            ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint,
            ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_uint),
        ]
        kernel.PeekNamedPipe.restype = ctypes.c_int
        kernel.ReadFile.argtypes = [
            ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_uint), ctypes.c_void_p,
        ]
        kernel.ReadFile.restype = ctypes.c_int
        buf = ctypes.create_string_buffer(4096)
        got = ctypes.c_uint()
        available = ctypes.c_uint()
        while self._handle is not None:
            if not kernel.PeekNamedPipe(self._handle, None, 0, None, ctypes.byref(available), None):
                return
            if not available.value:
                time.sleep(0.02)
                continue
            if not kernel.ReadFile(self._handle, buf, min(4096, available.value), ctypes.byref(got), None):
                return
            if not got.value:
                continue
            try:
                sys.stdout.buffer.write(buf.raw[: got.value])
                sys.stdout.buffer.flush()
            except OSError:
                return

    def _copy_in(self) -> None:
        kernel = self._kernel
        kernel.CreateFileW.argtypes = [
            ctypes.c_wchar_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p,
            ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p,
        ]
        kernel.CreateFileW.restype = ctypes.c_void_p
        kernel.WriteFile.argtypes = [
            ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_uint), ctypes.c_void_p,
        ]
        kernel.WriteFile.restype = ctypes.c_int
        kernel.ReadFile.argtypes = [
            ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_uint), ctypes.c_void_p,
        ]
        kernel.ReadFile.restype = ctypes.c_int
        # The Python stdin handle does not observe console input records from
        # this thread. CONIN$ is the buffer those keystrokes enter.
        console = kernel.CreateFileW("CONIN$", 0x80000000, 0x1 | 0x2, None, 3, 0, None)
        if not console or console == ctypes.c_void_p(-1).value:
            return
        incoming = ctypes.create_string_buffer(256)
        got = ctypes.c_uint()
        sent = ctypes.c_uint()
        while self._handle is not None and kernel.ReadFile(console, incoming, 256, ctypes.byref(got), None) and got.value:
            if not kernel.WriteFile(self._handle, incoming, got.value, ctypes.byref(sent), None):
                return

    def close(self) -> None:
        handle = self._handle
        self._handle = None
        if not handle:
            return
        kernel = self._kernel
        kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        kernel.CloseHandle(handle)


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
    if j == i and i < len(s):
        j = i + 1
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
            i = j if j > i else i + 1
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
        angles = 0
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
            # A template argument list contains commas: pair<long long, int>.
            if ch == "<" and depth == 0:
                angles += 1
                buf += ch
                continue
            if ch == ">" and depth == 0 and angles:
                angles -= 1
                buf += ch
                continue
            if ch == "," and depth == 0 and angles == 0:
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
    # Functions defined in this file. Step into those; step over library calls.
    user_fns = set(re.findall(r"(?m)^[ \t]*(?:[\w:<>,\*&]+\s+)+([A-Za-z_]\w*)\s*\(", src_text))
    user_fns -= {"if", "for", "while", "switch", "return", "catch"}
    rust_ends = rust_fn_end_lines(src_text) if lang == "rust" else {}
    sess = GdbSession(gdb=gdb, binary=binary, args=argv)
    outcome = "return"
    exit_code = 0
    uncaught = False
    frames_open: dict[str, int] = {}
    pending_return: dict[str, Any] = {}
    # A human typing at cin can sit on one step for a long time. A file or a
    # pipe is already complete, so a stuck step is still a hang.
    interactive = stdin_path is None and bool(getattr(sys.stdin, "isatty", lambda: False)())
    run_timeout = 3600.0 if interactive else 15.0
    # A regular file on modern GDB is `run < file`, so the program's stdout
    # stays on the MI pipe. Old Windows GDB ignores that redirect.
    tty_file = stdin_path is not None and sys.platform == "win32" and _gdb_major(gdb) < 8
    tty_copy: Path | None = None
    tty_prefix = b""
    bridge: _WindowsConsoleBridge | None = None
    try:
        sess.start()
        sess.cmd("-gdb-set confirm off")
        sess.cmd("-gdb-set pagination off")
        # A shell wrapper (the Windows default) can exit before the inferior
        # exists; the next step then fails with "The program is not being run."
        sess.cmd("-gdb-set startup-with-shell off")
        sess.cmd("-gdb-set new-console off")
        # Older GDB ignores unknown set commands with an error; that is fine.
        sess.cmd(f"-gdb-set print elements {MAX_ITEMS}")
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
        # Do not step into the C++ standard library. Those frames are not the
        # algorithm, and printing them on every line dominates the trace.
        for pat in ("^std::", "^__gnu_cxx::", "^__cxxabiv1::"):
            sess.cli(f"skip -rfunction {pat}")
        recs = sess.cmd(f"-break-insert {_mi_quote(entry)}")
        if last_error(recs):
            # Fall back to an unquoted insert or the C ABI main.
            recs = sess.cmd(f"-break-insert {entry}")
            if last_error(recs) and entry != "main":
                sess.cmd("-break-insert main")
        # GDB's own stdin is the MI pipe, so an interactive inferior must be
        # attached to the real terminal. A file or a pipe is redirected.
        if interactive and sys.platform == "win32":
            # GDB 18 cannot open the CON device (error 0x57). The pipe is the
            # inferior's stdin and stdout, bridged to this console.
            bridge = _WindowsConsoleBridge()
            device = bridge.start()
            if device:
                sess.cli(f"set inferior-tty {device}")
            else:
                sess.cmd("-gdb-set new-console on")
            recs = sess.cmd("-exec-run", running=True, timeout=run_timeout)
        elif interactive:
            sess.cli("set inferior-tty /dev/tty")
            recs = sess.cmd("-exec-run", running=True, timeout=run_timeout)
        elif tty_file and stdin_path is not None:
            # Same handle is stdin and stdout, so this is a private copy.
            tty_copy, tty_prefix = _private_tty_copy(stdin_path)
            device = tty_copy.as_posix()
            quoted = f'"{device}"' if " " in device else device
            sess.cli(f"set inferior-tty {quoted}")
            recs = sess.cmd("-exec-run", running=True, timeout=run_timeout)
        elif stdin_path is not None:
            redirected = str(stdin_path.resolve()).replace("\\", "/").replace('"', "")
            sess.cli("set startup-with-shell on")
            recs = sess.cli(f'run < "{redirected}"', running=True, timeout=run_timeout)
        else:
            recs = sess.cmd("-exec-run", running=True, timeout=run_timeout)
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
        written: dict[int, set[str]] = {}
        objects: dict[str, dict[str, Any]] = {}  # key -> {oid, items}
        next_oid = 1
        pending_return: dict[str, Any] = {}
        raised = False
        handled = False

        def user_stack(frames: list[dict[str, Any]]) -> list[dict[str, Any]]:
            return [f for f in frames if is_user_frame(f, user_files)]

        def frame_stem(fr: dict[str, Any]) -> str:
            return _fn_stem(fr.get("func"))

        def stack_keys(users: list[dict[str, Any]]) -> list[str]:
            # Depth from the root, not the program counter. The counter changes
            # on every step of one frame; the depth stays put until that frame
            # returns, including when the same function calls itself.
            n = len(users)
            return [f"{frame_stem(fr)}#{n - 1 - i}" for i, fr in enumerate(users)]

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

        def list_vars(focus: str = "") -> list[dict[str, Any]]:
            # simple-values leaves containers as {...}. Expanding every one on
            # every line is what makes a graph trace take minutes, so only a
            # container named on this source line is printed, and only up to
            # the element cap set above.
            r = sess.cmd("-stack-list-variables --simple-values")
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
                        for item in out:
                            raw = str(item.get("value") or "").strip()
                            name = str(item.get("name") or "")
                            parsed = parse_gdb_value(raw) if raw else None
                            omitted = raw in {"", "{...}", "..."} or raw.startswith("{") or raw.endswith("]")
                            if (
                                omitted
                                and name
                                and focus
                                and not isinstance(parsed, (int, float, list))
                                and re.search(rf"\b{re.escape(name)}\b", focus)
                            ):
                                shown = evaluate(name)
                                if shown:
                                    item["value"] = shown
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

        type_cache: dict[str, str] = {}
        focus_line = [""]

        def _storage_kind(name: str, storage: str) -> str:
            if storage != "adapter":
                return storage
            if name not in type_cache:
                text = ""
                for rec in sess.cli(f"whatis {name}"):
                    if rec.get("kind") == "~":
                        text += str(rec.get("text") or "")
                type_cache[name] = text
            text = type_cache[name]
            if "priority_queue" in text:
                return "priority_queue"
            if "stack" in text and "queue" not in text:
                return "stack"
            if "queue" in text:
                return "queue"
            return "vector"

        def snapshot_arrays(fr_id: int, variables: list[dict[str, Any]], loc: dict[str, int]) -> None:
            nonlocal next_oid

            def _publish_rust_map(fr: int, bound: str, entries: list[tuple[Any, Any]], here: dict[str, int]) -> None:
                nonlocal next_oid
                encoded = [[enc_value(key), enc_value(val)] for key, val in entries[:MAX_ITEMS]]
                snap = {"kind": "dict", "entries": encoded, "len": len(entries)}
                key = f"{fr}:{bound}"
                current = {json.dumps(enc_value(k), sort_keys=True): (k, v) for k, v in entries}
                if key not in objects:
                    oid = next_oid
                    next_oid += 1
                    objects[key] = {"oid": oid, "entries": current}
                    log.add("obj.new", "reconstructed", {
                        "lane": 0, "fr": fr, "loc": here, "oid": oid, "gen": 1,
                        "type": {"name": "HashMap", "kind": "dict"}, "snap": snap,
                    })
                    log.add("var.set", "observed", {
                        "lane": 0, "fr": fr, "loc": here, "scope": "local",
                        "name": bound, "v": {"t": "ref", "oid": oid},
                    })
                    return
                oid = objects[key]["oid"]
                old = objects[key]["entries"]
                if old == current:
                    return
                for ident, (k, v) in current.items():
                    prev = old.get(ident)
                    if prev is None:
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0, "fr": fr, "loc": here, "oid": oid,
                            "op": "set", "path": [enc_value(k)], "v": enc_value(v),
                        })
                    elif prev[1] != v:
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0, "fr": fr, "loc": here, "oid": oid,
                            "op": "set", "path": [enc_value(k)], "v": enc_value(v), "old": enc_value(prev[1]),
                        })
                for ident, (k, v) in old.items():
                    if ident not in current:
                        log.add("obj.mut", "reconstructed", {
                            "lane": 0, "fr": fr, "loc": here, "oid": oid,
                            "op": "delete", "path": [enc_value(k)], "old": enc_value(v),
                        })
                objects[key]["entries"] = current

            ints: dict[str, int] = {}
            arrays: list[tuple[str, list[Any], str]] = []
            ptrs: list[tuple[str, str]] = []
            for item in variables:
                name = str(item.get("name") or "")
                raw = str(item.get("value") or "")
                if not name or name.startswith("__"):
                    continue
                if lang == "rust":
                    if "hash::map::HashMap" in raw:
                        entries = _rust_hashmap_entries(evaluate, name)
                        if entries is not None:
                            _publish_rust_map(fr_id, name, entries, loc)
                            continue
                    rust_items = parse_rust_list(raw)
                    if rust_items is None and ("alloc::vec::Vec" in raw or "RawVec" in raw):
                        rust_items = _rust_vec_items(sess, evaluate, name)
                    if rust_items is None and ("data_ptr" in raw or "&mut [" in raw or raw.strip().startswith("&[")):
                        rust_items = _rust_slice_items(sess, evaluate, name)
                    if rust_items is not None:
                        arrays.append((name, rust_items, "array"))
                        continue
                parsed = parse_gdb_value(raw)
                if isinstance(parsed, int):
                    ints[name] = parsed
                elif isinstance(parsed, list) and all(isinstance(x, (int, float)) for x in parsed):
                    arrays.append((name, parsed, "array"))
                elif lang == "cpp" and (raw.startswith("{") or "vector" in raw or "queue" in raw or raw in {"{...}", "..."}):
                    got = _cxx_container(evaluate, name)
                    if got:
                        items, storage = got
                        arrays.append((name, _plain_items(items), _storage_kind(name, storage)))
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
                        arrays.append((name, parsed, "array"))
            def publish(key: str, items: list[Any], storage: str, bound: str | None = None) -> int:
                nonlocal next_oid
                encoded: list[Any] = []
                for i, item in enumerate(items[:MAX_ITEMS]):
                    if isinstance(item, list):
                        encoded.append({"t": "ref", "oid": publish(f"{key}[{i}]", item, "vector")})
                    else:
                        encoded.append(enc_value(item))
                snap = {"kind": "list", "items": encoded, "len": len(items), **({"trunc": True} if len(items) > MAX_ITEMS else {})}
                type_name = {"priority_queue": "priority_queue", "queue": "queue", "stack": "stack", "vector": "vector"}.get(storage, "array")
                if key not in objects:
                    oid = next_oid
                    next_oid += 1
                    objects[key] = {"oid": oid, "items": items}
                    log.add("obj.new", "reconstructed", {
                        "lane": 0, "fr": fr_id, "loc": loc, "oid": oid, "gen": 1,
                        "type": {"name": type_name, "kind": "list"}, "snap": snap,
                    })
                    if bound:
                        log.add("var.set", "observed", {
                            "lane": 0, "fr": fr_id, "loc": loc,
                            "scope": "global" if key.startswith("g:") else "local",
                            "name": bound, "v": {"t": "ref", "oid": oid},
                        })
                else:
                    oid = objects[key]["oid"]
                    old_items = objects[key]["items"]
                    if old_items != items:
                        objects[key]["items"] = items
                        # A priority_queue's internal sift is not stepped. One replace is the
                        # verified before-and-after. A C array keeps the index that changed.
                        if storage == "array":
                            n = max(len(old_items), len(items))
                            for i in range(min(n, MAX_ITEMS)):
                                ov = old_items[i] if i < len(old_items) else None
                                nv = items[i] if i < len(items) else None
                                if ov != nv and not isinstance(nv, list) and not isinstance(ov, list):
                                    rec: dict[str, Any] = {
                                        "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                                        "op": "set", "path": [i], "v": enc_value(nv),
                                    }
                                    if ov is not None:
                                        rec["old"] = enc_value(ov)
                                    log.add("obj.mut", "reconstructed", rec)
                        else:
                            log.add("obj.mut", "reconstructed", {
                                "lane": 0, "fr": fr_id, "loc": loc, "oid": oid,
                                "op": "replace", "snap": snap,
                            })
                return oid

            for name, items, storage in arrays:
                key = f"{fr_id}:{name}"
                oid = publish(key, items, storage, name)
                if storage == "priority_queue" and focus_line[0]:
                    fn = None
                    if re.search(rf"\b{re.escape(name)}\s*\.\s*(?:push|emplace)\b", focus_line[0]):
                        fn = "std.priority_queue.push"
                    elif re.search(rf"\b{re.escape(name)}\s*\.\s*pop\b", focus_line[0]):
                        fn = "std.priority_queue.pop"
                    if fn:
                        log.add("call.native", "observed", {
                            "lane": 0, "fr": fr_id, "fn": fn, "args": [{"t": "ref", "oid": oid}],
                        })
            # Globals are not in -stack-list-variables. A name on this line that is
            # not a local is read only when it is actually a container.
            if lang == "cpp" and focus_line[0]:
                seen = {str(v.get("name") or "") for v in variables}
                skip = {"if", "for", "while", "return", "int", "auto", "const", "void", "struct", "class",
                        "using", "else", "switch", "case", "new", "this", "long", "short", "bool", "char",
                        "true", "false", "std", "unsigned", "signed"}
                tried = 0
                for ident in re.findall(r"\b[A-Za-z_]\w*\b", focus_line[0].split("//", 1)[0]):
                    if ident in seen or ident in skip:
                        continue
                    seen.add(ident)
                    tried += 1
                    if tried > 6:
                        break
                    got = _cxx_container(evaluate, ident)
                    if not got:
                        continue
                    items, storage = got
                    publish(f"g:{ident}", _plain_items(items), _storage_kind(ident, storage), ident)

        def sync_frames(frames: list[dict[str, Any]], stop: dict[str, Any] | None) -> list[dict[str, Any]]:
            nonlocal next_fr
            users = user_stack(frames)
            keys = stack_keys(users)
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
            by_key = dict(zip(keys, users))
            for name in entering:
                fr = by_key.get(name, {})
                fr_id = next_fr
                next_fr += 1
                frames_open[name] = fr_id
                args = []
                raw_args = fr.get("args") if isinstance(fr, dict) else None
                if isinstance(raw_args, list):
                    for a in raw_args:
                        if isinstance(a, dict) and a.get("name"):
                            args.append({"name": a["name"], "v": enc_value(parse_gdb_value(str(a.get("value") or "")))})
                shown = frame_stem(fr) or name.split("#", 1)[0]
                log.add("frame.enter", "observed", {
                    "lane": 0,
                    "fr": fr_id,
                    "fn": {"name": shown, "qualname": shown, "fid": 1, "line": int(fr.get("line") or 0) or 1},
                    "args": args,
                    "loc": loc_of(fr),
                })
            last_user_stack[:] = keys
            return users

        steps = 0
        current = recs
        recovered = False
        cached_frames: list[dict[str, Any]] = []
        last_fn = ""
        last_level: Any = None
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
                # finish in the outermost frame. Recover once; a second error
                # means stepping cannot proceed, and looping here never returns.
                msg = last_error(current) or ""
                if not recovered and ("outermost" in msg.lower() or "not meaningful" in msg.lower()):
                    recovered = True
                    current = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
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
            recovered = False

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
                current = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
                steps += 1
                continue

            stop_fr = _stop_frame(stop)
            fn = str(stop_fr.get("func") or "")
            level = stop_fr.get("level")
            if not cached_frames or fn != last_fn or level != last_level:
                cached_frames = list_frames()
                last_fn, last_level = fn, level
            if cached_frames and stop_fr.get("line"):
                top = dict(cached_frames[0])
                top["line"] = stop_fr.get("line")
                frames = [top, *cached_frames[1:]]
            else:
                frames = cached_frames
            if not frames:
                frame = _stop_frame(stop)
                if frame:
                    frames = [frame]
            users = sync_frames(frames, stop)
            top_user = users[0] if users else None
            current_frame = frames[0] if frames else _stop_frame(stop)
            in_user = bool(current_frame and is_user_frame(current_frame, user_files))

            if in_user and top_user:
                fr_id = frames_open.get(stack_keys(users)[0], 0)
                loc = loc_of(top_user)
                line_no = loc.get("l")
                if line_no and last_line_at.get(fr_id) != line_no:
                    prev = last_line_at.get(fr_id)
                    if lang in {"c", "cpp"} and prev and 1 <= prev <= len(src_lines):
                        written.setdefault(fr_id, set()).update(names_written(src_lines[prev - 1]))
                    log.add("line", "observed", {"lane": 0, "fr": fr_id, "loc": loc})
                    last_line_at[fr_id] = line_no
                focus_line[0] = source_line(top_user)
                variables = list_vars(focus_line[0])
                # var.set for scalar ints
                for item in variables:
                    name = str(item.get("name") or "")
                    if not name or name.startswith("__") or item.get("arg") in {"1", 1, "true", True}:
                        # still snapshot arrays even if args
                        pass
                snapshot_arrays(fr_id, variables, loc)
                for item in variables:
                    name = str(item.get("name") or "")
                    if not name or name.startswith("__") or str(item.get("arg")) in {"1", "true"}:
                        continue
                    raw = str(item.get("value") or "").strip()
                    key = f"var:{fr_id}:{name}"
                    parsed = parse_gdb_value(raw)
                    # Stack garbage and debugger placeholders are not algorithm state.
                    # Only scalar integers are gated: containers stay on the array path.
                    unavailable = raw.startswith("<") and raw.endswith(">")
                    unread = (
                        lang in {"c", "cpp"}
                        and isinstance(parsed, int)
                        and name not in written.get(fr_id, ())
                    )
                    if unavailable or unread:
                        if objects.get(key) != "uninit":
                            objects[key] = "uninit"
                            log.add("var.set", "observed", {
                                "lane": 0, "fr": fr_id, "loc": loc, "scope": "local",
                                "name": name, "v": {"t": "none"},
                            })
                        continue
                    if isinstance(parsed, int):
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
                    stem = frame_stem(top_user)
                    line_here = loc_of(top_user).get("l")
                    if stem != "main" and line_here and rust_ends.get(stem) == line_here:
                        is_return = True
                # Outermost user frame (typically main): continue through a return
                if is_return and len(users) <= 1:
                    current = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
                elif is_return:
                    current = sess.cmd("-exec-finish", running=True, timeout=run_timeout)
                else:
                    calls = set(re.findall(r"\b([A-Za-z_]\w*)\s*\(", text))
                    command = "-exec-step" if calls & user_fns else "-exec-next"
                    current = sess.cmd(command, running=True, timeout=run_timeout)
            else:
                # Library / trampoline: step out, or continue if finish is meaningless.
                current = sess.cmd("-exec-finish", running=True, timeout=run_timeout)
                if last_error(current) and not last_stop(current):
                    current = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
        else:
            log.add("gap", "observed", {
                "lane": 0,
                "reason": "truncated",
                "scope": "events",
                "detail": f"stopped after {MAX_STEPS} debugger steps",
            })
            sess.cmd("-exec-continue", running=True, timeout=run_timeout)
        if gdb_failed:
            # Stepping stopped, but the program can still finish and print.
            tail = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
            maybe = _exit_from(tail)
            if maybe is not None:
                exit_code = maybe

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
        if tty_copy is not None:
            _emit_tty_stdout(tty_copy, tty_prefix)
            try:
                tty_copy.unlink()
            except OSError:
                pass
        if bridge is not None:
            bridge.close()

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





def _cxx_vector(evaluate, expr: str) -> list[Any] | None:
    """Read a libstdc++ or libc++ vector's live storage. No inferior call.

    A failed expression returns None. A size outside 0..MAX_ITEMS is refused
    so an uninitialized pointer difference is not treated as a container.
    """
    for start, finish in (
        (f"({expr})._M_impl._M_start", f"({expr})._M_impl._M_finish"),
        (f"({expr}).__begin_", f"({expr}).__end_"),
    ):
        size = _eval_int(evaluate, f"{finish}-{start}")
        if size is None or size < 0 or size > 4096:
            continue
        if size == 0:
            if evaluate(start) is None:
                continue
            return []
        count = min(size, MAX_ITEMS)
        raw = evaluate(f"*({start})@{count}")
        parsed = parse_gdb_value(raw) if raw else None
        if not isinstance(parsed, list) or len(parsed) != count:
            continue
        items: list[Any] = []
        usable = False
        for i, item in enumerate(parsed):
            if isinstance(item, (int, float)):
                items.append(item)
                usable = True
                continue
            child = _cxx_vector(evaluate, f"({start})[{i}]")
            if child is not None:
                items.append(child)
                usable = True
                continue
            cell = _cxx_cell(item)
            if isinstance(cell, (list, int, float, tuple)):
                usable = True
            items.append(cell)
        if usable:
            return items
    return _cxx_vector_bool(evaluate, expr)


def _ptr_int(raw: str | None) -> int | None:
    if not raw:
        return None
    for tok in str(raw).replace(",", " ").split():
        if tok.startswith("0x"):
            try:
                return int(tok, 16)
            except ValueError:
                continue
    return None


def _bits_from_words(words: list[int], start_offset: int, size: int, bits: int) -> list[int]:
    """Unpack a bit vector. Bit 0 of the vector is ``start_offset`` in the first word."""
    out: list[int] = []
    for i in range(size):
        bit = start_offset + i
        word, off = divmod(bit, bits)
        if word >= len(words):
            break
        out.append(1 if (int(words[word]) >> off) & 1 else 0)
    return out


def _cxx_vector_bool(evaluate, expr: str) -> list[int] | None:
    """libstdc++ ``vector<bool>`` from its bit iterator. No inferior call.

    The ordinary vector path does not apply: the storage is packed words, not
    ``bool`` elements. Missing fields return None rather than a guessed list.
    """
    start_off = _eval_int(evaluate, f"({expr})._M_impl._M_start._M_offset")
    fin_off = _eval_int(evaluate, f"({expr})._M_impl._M_finish._M_offset")
    if start_off is None or fin_off is None or start_off < 0 or fin_off < 0:
        return None
    start_p = _ptr_int(evaluate(f"({expr})._M_impl._M_start._M_p"))
    finish_p = _ptr_int(evaluate(f"({expr})._M_impl._M_finish._M_p"))
    bits = _eval_int(evaluate, f"sizeof(*({expr})._M_impl._M_start._M_p)*8")
    if start_p is None or finish_p is None or bits not in (32, 64):
        return None
    word_bytes = bits // 8
    span = finish_p - start_p
    if span < 0 or span % word_bytes != 0:
        return None
    size = (span // word_bytes) * bits + fin_off - start_off
    if size < 0 or size > 4096:
        return None
    if size == 0:
        return []
    count = min(size, MAX_ITEMS)
    nwords = (start_off + count + bits - 1) // bits
    if nwords <= 0 or nwords > 128:
        return None
    raw = evaluate(f"*({expr})._M_impl._M_start._M_p@{nwords}")
    parsed = parse_gdb_value(raw) if raw else None
    if nwords == 1 and isinstance(parsed, int):
        parsed = [parsed]
    if not isinstance(parsed, list) or len(parsed) != nwords:
        return None
    words: list[int] = []
    for word in parsed:
        if not isinstance(word, int):
            return None
        words.append(word)
    return _bits_from_words(words, start_off, count, bits)


def _plain_items(items: list[Any]) -> list[Any]:
    """Pairs become ``v, w`` text. Nested vectors stay lists so they get their own objects."""
    out: list[Any] = []
    for item in items:
        if isinstance(item, tuple) and len(item) == 2:
            out.append(f"{item[0]}, {item[1]}")
        elif isinstance(item, list):
            out.append(_plain_items(item))
        else:
            out.append(item)
    return out


def _cxx_cell(item: Any) -> Any:
    """A std::pair as its two observed fields. Anything else is left as printed."""
    if isinstance(item, dict) and "first" in item and "second" in item:
        return (item["first"], item["second"])
    return item


def _cxx_container(evaluate, name: str) -> tuple[list[Any], str] | None:
    """(items, storage) for a vector, or for the vector stored inside an adapter.

    ``adapter`` means the elements came from the wrapped container (``.c``).
    The caller decides queue, stack or priority_queue from the real type.
    """
    seq = _cxx_vector(evaluate, name)
    if seq is not None:
        return seq, "vector"
    for inner in (f"({name}).c", f"({name}).__c_"):
        seq = _cxx_vector(evaluate, inner)
        if seq is not None:
            return seq, "adapter"
    return None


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


_RUST_FIELDS = {
    "&str": ("str", 16, 8),
    "i8": ("i8", 1, 1), "u8": ("u8", 1, 1), "bool": ("bool", 1, 1),
    "i16": ("i16", 2, 2), "u16": ("u16", 2, 2),
    "i32": ("i32", 4, 4), "u32": ("u32", 4, 4),
    "i64": ("i64", 8, 8), "u64": ("u64", 8, 8),
    "isize": ("isize", 8, 8), "usize": ("usize", 8, 8),
}


def _rust_align(value: int, align: int) -> int:
    return (value + align - 1) & ~(align - 1)


def _rust_hashmap_entries(evaluate, name: str) -> list[tuple[Any, Any]] | None:
    """Entries of a std HashMap from hashbrown's control bytes and the buckets
    stored immediately before them. A mismatched count or pointer is refused."""
    shown = evaluate(name)
    if not shown or "hash::map::HashMap<" not in shown:
        return None
    found = re.search(r"HashMap<([^,<]+),\s*([^,<]+),", shown)
    if not found:
        return None
    key_layout = _RUST_FIELDS.get(found.group(1).strip())
    val_layout = _RUST_FIELDS.get(found.group(2).strip())
    if key_layout is None or val_layout is None:
        return None
    val_off = _rust_align(key_layout[1], val_layout[2])
    stride = _rust_align(val_off + val_layout[1], max(key_layout[2], val_layout[2]))
    if stride <= 0 or stride > 64:
        return None
    base = f"{name}.base.table.table"
    items = _eval_int(evaluate, f"{base}.items")
    mask = _eval_int(evaluate, f"{base}.bucket_mask")
    if items is None or mask is None or items < 0 or mask < 0:
        return None
    if items == 0:
        return []
    if items > MAX_ITEMS or mask > 4095 or items > mask + 1:
        return None
    ctrl = f"{base}.ctrl.pointer"

    def load(ty: str, delta: int) -> int | None:
        op = f"+ {delta}" if delta >= 0 else f"- {-delta}"
        return _eval_int(evaluate, f"*(({ctrl} as usize {op}) as *const {ty})")

    full: list[int] = []
    for index in range(mask + 1):
        byte = load("u8", index)
        if byte is None or not 0 <= byte <= 255:
            return None
        if byte < 128:
            full.append(index)
    if len(full) != items:
        return None
    entries: list[tuple[Any, Any]] = []
    seen: set[str] = set()

    def read_field(kind: str, delta: int) -> Any | None:
        if kind == "str":
            ptr = load("usize", delta)
            length = load("usize", delta + 8)
            if ptr is None or length is None or ptr == 0 or not 0 <= length <= 200:
                return None
            chars: list[int] = []
            for i in range(int(length)):
                byte = _eval_int(evaluate, f"*(({ptr} as usize + {i}) as *const u8)")
                if byte is None or not 0 <= byte <= 255:
                    return None
                chars.append(byte)
            try:
                return bytes(chars).decode("utf-8")
            except UnicodeDecodeError:
                return None
        if kind == "bool":
            bit = load("u8", delta)
            if bit not in (0, 1):
                return None
            return bit == 1
        return load(kind, delta)

    for index in full:
        start = -((index + 1) * stride)
        key = read_field(key_layout[0], start)
        val = read_field(val_layout[0], start + val_off)
        if key is None or val is None:
            return None
        ident = json.dumps(enc_value(key), sort_keys=True)
        if ident in seen:
            return None
        seen.add(ident)
        entries.append((key, val))
    return entries


def _mi_quote(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
