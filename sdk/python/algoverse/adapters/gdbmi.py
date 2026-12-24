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
import shlex
import signal
import subprocess
import sys
import tempfile
import threading
import time
import datetime
import uuid
from dataclasses import dataclass, field
from functools import lru_cache
from collections.abc import Callable
from pathlib import Path
from typing import Any, Literal, cast

from .cxx_budget import Limits, RecordingSpent, interrupt_process, kill_process
from .cxx_callables import find_callables, lambda_name
from .cxx_direct import VectorReads
from .cxx_loops import _QUOTED_OR_COMMENT, _code, backward_jumps, inner_names, line_ranges, loop_lines, through_loop
from .cxx_memo import ReadMemo
from .cxx_objects import ObjectGraph, Places
from .cxx_scopes import Declaration, Scopes, declarators
from .cxx_values import (CUT_TEXT, NOT_TEXT, TypeBook, array_type, array_values, bare_type, is_handle, literal_bytes,
                         scalar_value, template_parts, typed_items, utf8_text)
from .processes import kill_tree, spawn
from ..ir.output import OutputCapture

def _budget(name: str, default: int, low: int, high: int) -> int:
    """A recording budget the user may raise or lower; a value out of range or not a number is ignored."""
    try:
        n = int(os.environ.get(name, "") or default)
    except ValueError:
        return default
    return n if low <= n <= high else default


# Debugger steps recorded before recording stops (with a declared gap); the program runs on untraced.
MAX_STEPS = _budget("ALGOVERSE_MAX_STEPS", 20000, 100, 1_000_000)
MAX_LOOP_TURNS = 1000  # stops made inside one loop written on one line
# Each turn reads again everything the loop holds, so a container it fills makes
# the cost quadratic. This bounds the debugger queries spent on one loop's turns.
MAX_LOOP_QUERIES = 20000
# A copy of the program's own stdout and stderr, kept for the recording while `trace_native` runs.
_CAPTURE: OutputCapture | None = None


def _note_output(stream: str, data: bytes | str) -> None:
    """Keep a copy of bytes the program wrote and that are now passed on to the terminal."""
    cap = _CAPTURE
    if cap is not None:
        cap.feed(stream, data)

# What GDB expects a file name to be written in: the system code page on Windows.
FILE_NAME_ENCODING = "mbcs" if sys.platform == "win32" else "utf-8"
MAX_ITEMS = 256
_clipped = False  # a container held more than MAX_ITEMS during this recording


def _clip(count: int) -> int:
    """``count`` bounded by MAX_ITEMS, remembering that something was left out."""
    global _clipped
    if count > MAX_ITEMS:
        _clipped = True
        return MAX_ITEMS
    return count
_MI_LINE = re.compile(r"^\d*[\^*+=~@&]|^[(]gdb[)]")
_GLUED_STREAM = re.compile(r'([~@&])"(?:\\.|[^"\\])*"')
# An async record written after program output that had no trailing newline.
_GLUED_ASYNC = re.compile(r'(?<=.)(?=\*stopped,reason="|\*running,thread-id="|=thread-(?:group-)?(?:created|exited),|=library-(?:un)?loaded,)')
_NO_NEWLINE = "\x01"
_ILL_TYPED = re.compile(r"no member (?:or method )?named|not a structure", re.I)
# GDB never puts a command token on a console, target or log record, so digits in
# front of one are program output that had no newline.
_OUTPUT_DIGITS = re.compile(r'^(\d+)(?=[~@&]")')
# A value GDB cut at ``print elements``: ``255...}`` or ``"abc"...``. A bare
# ``{...}`` is only an unexpanded aggregate.
_CUT_VALUE = re.compile(r"""(?:[^{ .]\.\.\.\}|["']\.\.\.)""")
_THREAD_EXIT = re.compile(r"\s*\[Thread .+ exited with code \d+\]\s*")


def _unescape_mi(text: str) -> str:
    return text.replace(r"\n", "\n").replace(r"\t", "\t").replace(r"\"", '"').replace(r"\\", "\\")


# A name that a source line actually stores into. Comparisons (==, !=) do not count.
_WRITTEN = re.compile(
    r"(?:\+\+|--|>>)\s*([A-Za-z_]\w*)"
    r"|([A-Za-z_]\w*)\s*(?:\+\+|--|(?:[+\-*/%&|^]|<<|>>)?=(?!=))"
    r"|(?<![&])&([A-Za-z_]\w*)"  # scanf("%d", &n) and other pointer writes
)


_ALLOCATES = re.compile(r"\bnew\b|\b(?:m|c|re)alloc\s*\(")
# Calls that allocate with no ``new`` in the program's own source: released addresses may be reused by them too.
_LIBRARY_ALLOCATES = re.compile(r"\b(?:make_unique|make_shared|allocate_shared|allocate)\b|\bstrn?dup\s*\(")
_STARTS_THREADS = re.compile(r"\bstd::(?:j?thread|async)\b|\b(?:pthread_create|CreateThread|_beginthread(?:ex)?)\b|execution::par")
# ``p = new T``, ``p = new T[n]``, ``p = (T*)malloc(size)``: where the block's
# address lands, and what says how large it is.
_NEW_BLOCK = re.compile(
    r"([A-Za-z_]\w*(?:(?:->|\.)\w+|\[[^\]=]*\])*)\s*=\s*(?:\([^()=]*\*\s*\)\s*)?"
    r"(?:new\s+(?:\(\s*std::nothrow\s*\)\s*)?((?:struct\s+)?[A-Za-z_][\w:]*(?:\s*<[^;=()]*>)?\s*\**)"
    r"\s*(?:\[([^\]]+)\])?|(malloc|calloc|realloc)\s*\(([^;]*)\))")


def new_blocks(line: str, evaluate, unread: list[str] | None = None) -> list[tuple[str, int]]:
    """(expression that will hold the address, size in bytes) for each block ``line`` allocates.

    Read before the line runs; a size that cannot be read is left out, and named in ``unread``
    (a size that reads as zero is a block of no bytes, not an unread one).
    """
    found: list[tuple[str, int]] = []
    for match in _NEW_BLOCK.finditer(line):
        target, type_name, count, call, arguments = match.groups()
        if type_name:
            size = _eval_int(evaluate, f"sizeof({type_name.strip()})")
            if count and size is not None:
                many = _eval_int(evaluate, count)
                size = None if many is None else size * many
        else:
            depth, parts = 0, [""]
            for char in arguments:
                depth += (char == "(") - (char == ")")
                if depth < 0:
                    break
                if char == "," and not depth:
                    parts.append("")
                else:
                    parts[-1] += char
            values = [_eval_int(evaluate, part) for part in (parts[1:] if call == "realloc" else parts)]
            size = None
            known = [value for value in values if value is not None]
            if known and len(known) == len(values):
                size = known[0] * known[1] if call == "calloc" and len(known) == 2 else known[0]
        if size is None and unread is not None:
            unread.append(target)
        if size and size > 0:
            found.append((target, size))
    return found


_RELEASES = re.compile(
    r"\bfree\s*\(\s*([A-Za-z_][\w.\->\[\]]*)\s*\)|\bdelete(?:\s*\[\s*\])?\s+([A-Za-z_][\w.\->\[\]]*)")


# ``for (int i = a; i < b; i++) delete p[i];`` on one line: the debugger runs the
# whole loop in one step, so every element is released before it starts.
_COUNTED_RELEASE = re.compile(
    r"\bfor\s*\(\s*(?:(?:unsigned|long|short|int|size_t|std::size_t|auto)\s+)+(\w+)\s*=\s*([\w.]+)\s*;"
    r"\s*\1\s*<(=?)\s*([\w.]+(?:\(\))?)\s*;[^;()]*\)\s*\{?\s*"
    r"(?:delete(?:\s*\[\s*\])?\s+|free\s*\(\s*)([A-Za-z_]\w*)\s*\[\s*\1\s*\]\s*\)?\s*;")
_EACH_RELEASE = re.compile(
    r"\bfor\s*\(\s*(?:const\s+)?[\w:<>]+\s*\*\s*(\w+)\s*:\s*(\w+)\s*\)\s*\{?\s*(?:delete\s+|free\s*\(\s*)(\w+)\s*\)?\s*;")
_LOOP = re.compile(r"\b(?:for|while)\s*\(")


def released_by(line: str, evaluate) -> list[str] | None:
    """The expressions whose memory ``line`` releases, or None if they cannot be listed."""
    if not _RELEASES.search(line):
        return []
    if not _LOOP.search(line):
        return [found[1] or found[2] for found in _RELEASES.finditer(line)]
    # Only a loop whose one release is the whole element can be listed: ``delete p->next`` frees something else.
    if len(_RELEASES.findall(line)) != 1:
        return None
    each = _EACH_RELEASE.search(line)
    if each and each[1] == each[3]:
        # ``for (T* p : owner) delete p;``: the pointers are read from the vector before the loop runs.
        held = _cxx_vector(evaluate, each[2]) if reads_only(each[2]) else None
        if held is not None and all(isinstance(x, str) and _HEX.match(x) for x in held):
            return [f"(void*){x}" for x in held if int(x, 16)]
        return None
    counted = _COUNTED_RELEASE.search(line)
    if not counted:
        return None
    bounds = [_eval_int(evaluate, text) for text in (counted[2], counted[4])]
    first, last = bounds
    if first is None or last is None:
        return None
    start, end = first, last + (1 if counted[3] else 0)
    if not 0 <= end - start <= MAX_ITEMS:
        return None
    return [f"{counted[5]}[{index}]" for index in range(start, end)]


_BINDING = re.compile(r"\bauto\s*(?:&&|&)?\s*\[([^\]]+)\]")


def bound_names(code: str) -> set[str]:
    """The names a structured binding (``auto& [k, v]``) declares."""
    return {name.strip() for hit in _BINDING.findall(code) for name in hit.split(",") if name.strip()}


# A line that may write its names or may not.
_CONDITIONAL = re.compile(r"\b(?:if|for|while|else|switch|case)\b|\?|&&|\|\|")


def names_written(line: str) -> set[str]:
    """Names a C/C++ line assigns. Used so an unread local is not shown as a value."""
    code = line.split("//", 1)[0]
    # ``for (int x : xs)`` binds x with no assignment operator in sight.
    found: set[str] = set(_RANGE_FOR.findall(code))
    found.update(bound_names(code))
    for groups in _WRITTEN.findall(code):
        name = next((g for g in groups if g), "")
        if name and name not in {"if", "while", "for", "return", "switch"}:
            found.add(name)
    return found


_TYPED_NAME = (r"(?:(?:const|unsigned|signed|long|short|struct)\s+)*"
               r"[A-Za-z_][\w:]*(?:\s*<[^;()]*>)?(?:\s*[*&]+\s*|\s+)([A-Za-z_]\w*)\s*")
_FOR_DECLARES = re.compile(r"\bfor\s*\(\s*" + _TYPED_NAME + r"[=:{]")
# A loop variable that is a reference or a pointer names an element of the range. On one line it is read
# at the jump back, where the turn's body has run and the variable still names its element, as a copy
# would be. A variable whose type the debugger cannot name is not read, and is a gap.
_REFERENCE_RANGE = re.compile(r"\bfor\s*\(\s*[^:;()]*[&*][^:;()]*:(?!:)")
_RANGE_FOR_NAMED = re.compile(r"\bfor\s*\(\s*" + _TYPED_NAME + r":(?!:)")
_RANGE_FOR_BOUND = re.compile(r"\bfor\s*\(\s*[^:;()]*?\[\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\]\s*:(?!:)")


class _RangeFor:
    """The variables a range-for line declares: one name, or the names of a structured binding."""

    @staticmethod
    def findall(code: str) -> list[str]:
        named = _RANGE_FOR_NAMED.findall(code)
        if named:
            return named
        bound = _RANGE_FOR_BOUND.search(code)
        return [n.strip() for n in bound[1].split(",")] if bound else []

    @classmethod
    def search(cls, code: str):
        names = cls.findall(code)
        return (None, *names) if names else None


_RANGE_FOR = _RangeFor()
_LINE_DECLARES = re.compile(
    r"^\s*(?!(?:return|delete|else|case|goto|throw|static)\b)" + _TYPED_NAME + r"(?:;|=(?!=)|,|\{|\()")


def unset_on_arrival(line: str, from_above: bool) -> set[str]:
    """Names that ``line`` is about to declare, so they hold nothing yet.

    A ``for`` header declares only when the loop is entered, which is when the
    frame arrives from a line above it.
    """
    code = line.split("//", 1)[0]
    declared = _LINE_DECLARES.match(code)
    if declared:
        # Only what is declared: a name the line reads or assigns again keeps the value it has.
        return {declared[1], *(name for statement in code.split(";") for name, _ in declarators(statement.strip()))}
    loop = _FOR_DECLARES.search(code)
    if re.match(r"\s*for\b", code):  # a binding in a loop header exists once the loop is entered
        return ({loop[1]} if loop else set()) | bound_names(code) if from_above else set()
    return bound_names(code)


_LINE_IDENT = re.compile(r"\b[A-Za-z_]\w*\b")
_LINE_SKIP = {
    "if", "for", "while", "return", "int", "auto", "const", "void", "struct", "class",
    "using", "else", "switch", "case", "new", "this", "long", "short", "bool", "char",
    "true", "false", "std", "unsigned", "signed", "sizeof",
}


# What ``whatis`` prints for a number or a function. Neither has elements, so
# probing one for a container layout only costs failed round trips.
_NO_ELEMENTS = re.compile(
    r"type = (?:(?:const|volatile|unsigned|signed|char|short|int|long|bool|float|double|wchar_t|void) *)+&{0,2}"
    r"|type = .*\)(?: const)?"
)


def may_hold_elements(type_text: str) -> bool:
    """False when ``whatis`` found nothing, a number or a function."""
    text = type_text.strip()
    return bool(text) and not _NO_ELEMENTS.fullmatch(text)


def line_idents(line: str) -> set[str]:
    """Identifiers on a source line. The next stop re-reads these containers,
    because a stop is the start of the new line: the previous line has finished."""
    code = line.split("//", 1)[0]
    return {name for name in _LINE_IDENT.findall(code) if name not in _LINE_SKIP}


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
        _note_output("stdout", extra)


class _SecurityAttributes(ctypes.Structure):
    _fields_ = [("length", ctypes.c_uint32), ("descriptor", ctypes.c_void_p), ("inherit", ctypes.c_int)]


class _WindowsConsoleBridge:
    """Connect a Windows inferior to the terminal GDB itself cannot open.

    This GDB rejects ``set inferior-tty CON`` (error 0x57). A duplex named
    pipe is a tty path it can open, and the same handle is the program's
    stdin and stdout. Keystrokes are read from the real console and program
    output is written back there. The output side peeks instead of blocking
    on a read, because a blocking read on this handle also blocks the write
    of the next keystroke.
    """

    name: str
    _kernel: Any
    _handle: int | None

    def __init__(self) -> None:
        if sys.platform != "win32":  # made only on Windows; stated for the type checker
            raise OSError("the console bridge needs Windows")
        self.name = rf"\\.\pipe\algoverse-tty-{os.getpid()}-{uuid.uuid4().hex[:8]}"
        self._kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self._handle = self._open()
        self._ready = threading.Event()

    def _open(self) -> int | None:
        if sys.platform != "win32":  # made only on Windows; stated for the type checker
            raise OSError("the console bridge needs Windows")
        kernel = self._kernel
        kernel.CreateNamedPipeW.argtypes = [
            ctypes.c_wchar_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint,
            ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p,
        ]
        kernel.CreateNamedPipeW.restype = ctypes.c_void_p
        # The default permissions let everyone read the pipe, and with it what is typed.
        advapi = ctypes.WinDLL("advapi32", use_last_error=True)
        convert = advapi.ConvertStringSecurityDescriptorToSecurityDescriptorW
        convert.argtypes = [ctypes.c_wchar_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]
        kernel.LocalFree.argtypes = [ctypes.c_void_p]
        descriptor = ctypes.c_void_p()
        if not convert("D:P(A;;GA;;;OW)", 1, ctypes.byref(descriptor), None):
            return None
        attributes = _SecurityAttributes(ctypes.sizeof(_SecurityAttributes), descriptor, False)
        try:
            handle = kernel.CreateNamedPipeW(
                self.name, 0x3 | 0x00080000, 0x8, 1, 65536, 65536, 0, ctypes.byref(attributes)
            )
        finally:
            kernel.LocalFree(descriptor)
        if not handle or handle == ctypes.c_void_p(-1).value:
            return None
        return handle

    def start(self) -> str | None:
        if self._handle is None:
            return None
        threading.Thread(target=self._serve, name="algoverse-tty", daemon=True).start()
        return self.name

    def _serve(self) -> None:
        if sys.platform != "win32":  # made only on Windows; stated for the type checker
            raise OSError("the console bridge needs Windows")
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
                _note_output("stdout", buf.raw[: got.value])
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


def _write_stderr(chunk: bytes) -> None:
    out = getattr(sys.stderr, "buffer", None)
    if out is None:
        sys.stderr.write(chunk.decode("utf-8", "replace"))
    else:
        sys.stderr.flush()
        out.write(chunk)
    sys.stderr.flush()


def _debugger_note(text: str) -> bool:
    """GDB/MI chatter that is not the program's own stdout."""
    s = text.strip()
    if not s or s.startswith("(gdb)"):
        return True
    rest = _THREAD_EXIT.sub("", s).strip()
    return rest == "" and _THREAD_EXIT.search(s) is not None


def program_text(line: str) -> str:
    """``line`` as the program wrote it; see ``_program_part``."""
    if line.endswith(_NO_NEWLINE):
        return _program_part(line[:-1]).removesuffix("\n")
    return _program_part(line)


def _program_part(line: str) -> str:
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
# A printed element that can only be a real value: a number, a name, or a character.
_POINTER_VALUE = re.compile(r'^(0x[0-9a-fA-F]+)(?:\s+<[^>]*>)?(?:\s+("(?:\\.|[^"\\])*"))?$')
_PRINTED_SCALAR = re.compile(r"-?\d+(\.\d+)?([eE][+-]?\d+)?|-?(inf|nan\(.*\))|[A-Za-z_][\w:]*|-?\d+ '.*'|0x[0-9a-fA-F]+")


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _now_ns() -> int:
    return time.perf_counter_ns()


# A pair or tuple on its way into an event, before it has an object of its own.
_PENDING_TUPLE = "\x00tuple"


class EventLog:
    def __init__(self) -> None:
        self.events: list[dict[str, Any]] = []
        self.t0 = _now_ns()
        # Set where pairs and tuples are recorded as tuple objects (C++), as Python records its own.
        self.new_oid: Callable[[], int] | None = None
        self._tuples: dict[str, int] = {}
        self.unread_text: set[str] = set()  # why a recorded text is opaque

    def _settle(self, value: Any, where: dict[str, Any]) -> Any:
        """``value`` with each pending tuple replaced by a reference. A tuple is a value:
        the same contents are one object, which never changes."""
        if isinstance(value, list):
            return [self._settle(v, where) for v in value]
        if not isinstance(value, dict):
            return value
        if value == NOT_TEXT or value == CUT_TEXT:
            self.unread_text.add(value["type"])
        if value.get("t") != _PENDING_TUPLE:
            return {k: self._settle(v, where) for k, v in value.items()}
        if self.new_oid is None:
            return enc_value(value["text"])  # long text says it was cut
        items = [self._settle(v, where) for v in value["items"]]
        key = json.dumps(items, sort_keys=True)
        oid = self._tuples.get(key)
        if oid is None:
            oid = self._tuples[key] = self.new_oid()
            self.add("obj.new", "reconstructed", {
                **where, "oid": oid, "gen": 1,
                "type": {"name": "pair" if len(items) == 2 else "tuple", "kind": "tuple"},
                "snap": {"kind": "tuple", "items": items, "len": len(items)},
            })
        return {"t": "ref", "oid": oid}

    def add(self, k: str, p: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        if payload:
            # First: the tuples an event refers to are events before it.
            payload = self._settle(payload, {key: payload[key] for key in ("lane", "fr", "loc") if key in payload})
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


def credit_callee(events: list[dict[str, Any]], mark: int) -> None:
    """``finish`` stops right after the call, before the caller runs on. What the stop at
    ``events[mark:]`` found changed in objects and globals, the finished frame did, on its last line."""
    new = events[mark:]
    exits = [at for at, event in enumerate(new) if event["k"] == "frame.exit"]
    if len(exits) != 1:
        return
    at = exits[0]
    leaving = new[at]
    theirs: list[dict[str, Any]] = []
    after: list[dict[str, Any]] = []
    for event in new[at + 1:]:
        made = event["k"] in {"obj.new", "obj.mut"} or (event["k"] == "var.set" and event.get("scope") == "global")
        (theirs if made else after).append(event)
    ran = next((e["loc"] for e in reversed(events[:mark]) if e["k"] == "line" and e["fr"] == leaving["fr"]), None)
    if not theirs or ran is None:
        return
    for event in theirs:
        event["fr"], event["loc"] = leaving["fr"], ran
    times = sorted(event["t"] for event in new)
    events[mark:] = [*new[:at], *theirs, leaving, *after]
    for seq, t in enumerate(times, start=mark):
        events[seq]["seq"], events[seq]["t"] = seq, t


def unrecorded_includes(source: Path) -> list[str]:
    """The local files ``source`` includes that hold function bodies. Only ``source`` is stepped."""
    found, seen, todo = [], {source.resolve()}, [source]
    while todo:
        current = todo.pop()
        text = current.read_text(encoding="utf-8", errors="replace")
        for name in re.findall(r'^\s*#\s*include\s*"([^"]+)"', text, re.M):
            path = (current.parent / name).resolve()
            if path in seen or not path.is_file():
                continue  # already read, or a system header written in quotes
            seen.add(path)
            todo.append(path)
            code = " ".join(_code(line) for line in path.read_text(encoding="utf-8", errors="replace").splitlines())
            if re.search(r"\)\s*(?:const\b\s*)?(?:noexcept\b\s*)?(?::[^;{}]*)?\{", code):
                found.append(name)
    return found


def parse_mi_results(payload: str) -> dict[str, Any]:
    """Parse the ``k=v,k=v`` tail of a GDB/MI record into a dict."""
    values, _ = _parse_tuple_body(payload, 0, end_char=None)
    return cast("dict[str, Any]", values)  # a record's tail is ``k=v`` pairs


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
    end = s.find('"', i)
    if end >= 0 and s.find("\\", i, end) < 0:  # nothing escaped: most strings
        return s[i:end], end + 1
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


def declaration_lines(src_lines: list[str], name: str) -> list[int]:
    """Line numbers that declare ``name`` with a type, C or C++."""
    declares = re.compile(
        rf"^\s*(?!return\b|delete\b|else\b|case\b)(?:(?:const|static|struct|unsigned|signed|long|short)\s+)*"
        rf"[A-Za-z_][\w:]*(?:\s*<[^()]*>)?(?:\s*[*&]+\s*|\s+){re.escape(name)}\s*(?:\(|\{{|;|=(?!=)|\[|,)"
    )
    return [i for i, line in enumerate(src_lines, 1) if declares.match(line)]


def function_start(src_lines: list[str], func: str, line: int) -> int:
    """The header line of ``func`` above ``line``, or 1 when it is not found."""
    names = re.findall(r"[A-Za-z_]\w*", func.split("[abi:", 1)[0].split("(", 1)[0].split("<", 1)[0])
    if names:
        header = re.compile(rf"\b{re.escape(names[-1])}\s*\([^;]*$")
        for number in range(min(line, len(src_lines)), 0, -1):
            if header.search(src_lines[number - 1]):
                return number
    return 1


_CODE_NOISE = re.compile(r"""//.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'""")


def body_start(src_lines: list[str], line: int) -> int:
    """The line opening the function or lambda body that holds ``line``."""
    opened: list[int | None] = []  # per open brace: its line if it opens a body
    header = ""
    for number, text in enumerate(src_lines[:line], 1):
        for ch in text.split("//", 1)[0]:
            if ch == "{":
                block = re.match(r"\s*(?:else\s+)?(?:if|for|while|switch|catch)\b", header)
                body = not block and re.search(
                    r"(?:\)|\])\s*(?:(?:const|noexcept|override|final|mutable)\b\s*)*(?:->\s*[^{}();]+)?$", header)
                opened.append(number if body else None)
                header = ""
            elif ch == "}":
                if opened:
                    opened.pop()
                header = ""
            elif ch == ";" and header.count("(") == header.count(")"):
                header = ""
            else:
                header += ch
        header += " "
    return next((at for at in reversed(opened) if at is not None), line)


_INITIALISER = re.compile(r"(?:(?<!:):(?!:)|,|^)\s*([A-Za-z_]\w*)\s*[({]")


def member_initialisers(line: str) -> set[str]:
    """Members a line of a constructor's initialiser list sets: ``: size(0), head{nullptr}``."""
    code = _code(line).strip()
    return set() if code.endswith(";") else set(_INITIALISER.findall(code))


_CLASS_HEAD = re.compile(r"\b(?:struct|class)\s+([A-Za-z_]\w*)\s*(?:final\s*)?(?::[^{};()]*)?\{")
_INIT_ITEM = re.compile(r"\s*[\w:]+(?:\s*<[^<>;{}]*>)?\s*(?=[({])")


def _past_bracket(code: str, i: int) -> int:
    """The index after the bracket that closes the one at ``i``."""
    depth = 0
    for j in range(i, len(code)):
        depth += 1 if code[j] in "([{" else -1 if code[j] in ")]}" else 0
        if depth == 0:
            return j + 1
    return len(code)


def constructor_lines(src_lines: list[str], user_fns: set[str]) -> set[int]:
    """Lines that head a constructor written here which does more than store its arguments: it has
    a body, or its initialiser list calls a function of the program."""
    code = "\n".join(_code(line) for line in src_lines)
    found: set[int] = set()
    for name in set(_CLASS_HEAD.findall(code)):
        for hit in re.finditer(rf"(?<![\w~]){name}\s*\(", code):
            i = _past_bracket(code, hit.end() - 1)
            qualifier = re.compile(r"\s*(?:noexcept\b(?:\s*\([^()]*\))?)?\s*").match(code, i)
            i = qualifier.end() if qualifier else i
            listed = ""
            if code.startswith(":", i):
                i += 1
                while item := _INIT_ITEM.match(code, i):
                    end = _past_bracket(code, item.end())
                    listed += code[item.end():end]
                    i = len(code) - len(code[end:].lstrip())
                    if not code.startswith(",", i):
                        break
                    i += 1
            if not code.startswith("{", i):
                continue
            if not code[i + 1:].lstrip().startswith("}") or user_fns.intersection(re.findall(r"([A-Za-z_]\w*)\s*\(", listed)):
                found.add(code.count("\n", 0, hit.start()) + 1)
    return found


def is_constructor(func: str) -> bool:
    """``Box::Box`` or ``ns::Tree<int>::Tree``: the member function named after its class."""
    while (plain := re.sub(r"<[^<>]*>", "", func)) != func:
        func = plain
    parts = func.split("::")
    return len(parts) > 1 and parts[-1] == parts[-2]


def detour_to_end(src_lines: list[str], func: str, prev: int | None, line: int) -> bool:
    """True when a stop on ``func``'s closing brace cannot be the end of it.

    GCC can give the clean-up of a statement's temporaries the line of the
    function's closing brace, so GDB stops there in the middle of a statement.
    A plain statement followed by another one in its block cannot flow to the
    end of the function.
    """
    if not prev or not 1 <= prev < line <= len(src_lines):
        return False
    done = _CODE_NOISE.sub("", src_lines[prev - 1]).strip()
    if not done.endswith(";") or re.search(r"\b(return|throw|break|continue|goto|exit|abort)\b", done):
        return False
    following = next(
        (text for text in (_CODE_NOISE.sub("", later).strip() for later in src_lines[prev:line]) if text), ""
    )
    if not following or following.startswith(("}", "else", "case", "default")):
        return False
    start = function_start(src_lines, func, line)
    depth, opened = 0, False
    for number in range(start, line + 1):
        for char in _CODE_NOISE.sub("", src_lines[number - 1]):
            if char == "{":
                depth, opened = depth + 1, True
            elif char == "}":
                depth -= 1
                if opened and depth == 0:
                    return number == line
    return False


def deref_value(raw: str, type_text: str) -> str:
    """GDB prints a reference as ``@0x...: value``; keep the value."""
    if type_text.rstrip().endswith("&") or "(&)" in type_text:
        inline = re.match(r"@0x[0-9a-fA-F]+:\s*(.*)$", raw, re.S)
        if inline:
            return inline.group(1)
    return raw


_CHAR_POINTER = re.compile(r'^0x[0-9a-fA-F]+(?:\s+<[^>]*>)?\s+(".*)$', re.S)
_PRINTED_TEXT = re.compile(r'"((?:\\.|[^"\\])*)"(\.\.\.)?', re.S)


def parse_gdb_value(text: str) -> Any:
    """Best-effort decode of a GDB ``value=`` string (C literals, arrays)."""
    s = text.strip()
    if s == "void":
        return None
    if _INT.match(s):
        return int(s)
    if _HEX.match(s):
        return s
    pointed = _CHAR_POINTER.match(s)  # a char pointer prints as its address and its text
    if pointed:
        s = pointed[1]
    if s.startswith('"'):
        literal = _PRINTED_TEXT.fullmatch(s)
        if literal and literal[2]:
            return dict(CUT_TEXT)
        decoded = utf8_text(literal_bytes(literal[1])) if literal else None
        return dict(NOT_TEXT) if decoded is None else decoded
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


def libstd_string(raw: str) -> str | dict[str, str] | None:
    """The characters of a libstdc++ string already printed by GDB.

    The dump carries ``_M_p`` and ``_M_string_length``. Nothing is called in
    the program. The local buffer is ignored because it contains bytes past
    the length.
    """
    length = re.search(r"_M_string_length = (\d+)", raw)
    ptr = re.search(r'_M_p = 0x[0-9a-fA-F]+ "((?:\\.|[^"\\])*)"', raw)
    if not length or not ptr:
        return None
    n = int(length.group(1))  # in bytes
    data = literal_bytes(ptr.group(1))
    if data is None or len(data) < n:
        return None
    text = utf8_text(data[:n])
    return dict(NOT_TEXT) if text is None else text


# Kinds of value the reader could not decode and showed as opaque: said as a gap at the end of the run.
_UNRENDERED: set[str] = set()


def _plain_scalar(x: Any) -> bool:
    """A number or a text of the program: not an address, and not a library object's dump."""
    return isinstance(x, (bool, int, float)) or (isinstance(x, str) and not _HEX.match(x) and "_M_" not in x)


def _tuple_part(x: Any) -> bool:
    """What a recorded tuple can hold: a plain value, a reference, or another such tuple."""
    if isinstance(x, tuple):
        return len(x) >= 2 and all(_tuple_part(v) for v in x)
    if isinstance(x, dict):
        return x.get("t") in {"ref", "none", "opaque", "str"}
    return _plain_scalar(x)


def enc_value(v: Any) -> dict[str, Any]:
    if isinstance(v, dict) and v.get("t") in {"ref", "none", "opaque", "str"}:
        return v  # already a reference made by the object graph
    if v is None:
        return {"t": "none"}
    if isinstance(v, bool):
        return {"t": "bool", "v": v}
    if isinstance(v, int):
        return {"t": "int", "v": v}
    if isinstance(v, float):
        if v != v or v in (float("inf"), float("-inf")):
            return {"t": "float", "s": "nan" if v != v else ("inf" if v > 0 else "-inf")}
        return {"t": "float", "v": v}
    if isinstance(v, list):
        items = [enc_value(x) for x in v[:_clip(len(v))]]
        snap: dict[str, Any] = {"kind": "list", "items": items, "len": len(v)}
        if len(v) > MAX_ITEMS:
            snap["trunc"] = True
        return {"t": "ref", "oid": -1, "snap": snap}  # oid filled by caller if needed
    if isinstance(v, str) and _HEX.match(v):
        return {"t": "opaque", "type": "pointer"}
    if isinstance(v, str) and v.startswith("<std::") and "_M_" in v:
        # The debugger's dump of a library object (a smart pointer), not a value of the program.
        _UNRENDERED.add("library object")
        return {"t": "opaque", "type": "library object"}
    if isinstance(v, str):
        return {"t": "str", "v": v} if len(v) <= 200 else {"t": "str", "v": v[:200], "len": len(v), "trunc": True}
    if isinstance(v, dict):
        text = _struct_text(v)
        if text is not None:
            return {"t": "str", "v": text[:200]}
    if isinstance(v, tuple) and len(v) >= 2 and all(_tuple_part(x) for x in v):
        return {"t": _PENDING_TUPLE, "items": [enc_value(x) for x in v], "text": ", ".join(str(x) for x in v)}
    # A composite the reader could not decode (a map held inside a map, a library internal):
    # its printed form is not the program's value, so it is not recorded as one.
    _UNRENDERED.add(type(v).__name__)
    return {"t": "opaque", "type": "composite"}


# Listing a deep stack costs the debugger and this parser one entry per frame, on
# every stop. Past this depth only the innermost frames are asked for.
_DEEP_STACK = 40
_TOP_FRAMES = "-stack-list-frames 0 7"


def splice_frames(top: list[dict[str, Any]], cached: list[dict[str, Any]], depth: int
                  ) -> list[dict[str, Any]] | None:
    """The stack of ``depth`` frames, from its innermost ``top`` and an earlier listing.

    Frames below the innermost few are the same activations as before. The last
    frame of ``top`` is where the two meet, and must agree with the earlier one.
    """
    start = len(cached) - (depth - len(top) + 1)
    if not top or start < 0 or start >= len(cached):
        return None
    if any(top[-1].get(key) != cached[start].get(key) for key in ("func", "addr", "line", "fullname")):
        return None
    joined = top[:-1] + cached[start:]
    return [{**frame, "level": str(level)} for level, frame in enumerate(joined)]


# How a line begins when its braces belong to a statement and not to a function.
_BLOCK_STATEMENT = re.compile(r"(?:if|else|for|while|switch|do|case|default|try|catch)\b|\{")


def _heads_function(text: str, func: str) -> bool:
    """Whether the one-line block in ``text`` is the body of ``func``, not of a guard or loop in it."""
    if _BLOCK_STATEMENT.match(text):
        return False
    name = _fn_stem(func).rsplit("::", 1)[-1].split("<", 1)[0]
    if name.startswith("operator"):
        return "operator" in text
    return bool(re.search(rf"\b{re.escape(name)}\s*(?:<[^()]*>)?\s*\(", text))


@lru_cache(maxsize=4096)
def _fn_stem(func: str | None) -> str:
    if not func:
        return "<unknown>"
    name = re.sub(r"\[abi:\w+\]", "", func.strip())
    if "(" in name:
        # ``Cmp::operator()(int, int)``: the first parentheses are the name.
        name = name.split("operator()", 1)[0] + "operator()" if "operator()" in name else name.split("(", 1)[0].strip()
    # ``f<int>`` is the user's ``f``.
    if not name.startswith(("operator", "<")):
        while (bare := re.sub(r"<[^<>]*>", "", name)) != name and bare:
            name = bare
    # C++ qualified, then C# Program.Add
    if "::" in name:
        name = name.rsplit("::", 1)[-1]
    elif "." in name:
        name = name.rsplit(".", 1)[-1]
    return name or "<unknown>"


# What GCC writes itself to build a file's globals. It claims the user's file, at lines that did
# not run, but no line of the program calls it.
_STARTUP_FUNCTION = re.compile(r"_GLOBAL__sub_I|_*static_initialization_and_destruction")


def is_user_frame(frame: dict[str, Any], user_files: set[str]) -> bool:
    if _STARTUP_FUNCTION.match(str(frame.get("func") or "")):
        return False
    full = frame.get("fullname") or frame.get("file") or ""
    return bool(full) and _norm_path(full) in {_norm_path(u) for u in user_files}


@lru_cache(maxsize=4096)
def _norm_path(p: str) -> str:
    # Cached: every step asks about every frame of the stack, and resolving a
    # path asks the filesystem.
    try:
        return str(Path(p).resolve()).replace("\\", "/").lower()
    except (OSError, RuntimeError):
        return p.replace("\\", "/").lower()


# ``int *``, ``const unsigned long long *``, ``double * const``.
_SCALAR_POINTER = re.compile(
    r"\s*(?:const\s+|volatile\s+)*(?:(?:unsigned|signed|short|long)\s+)*"
    r"(?:int|long|short|char|bool|float|double|unsigned|signed|size_t|u?int(?:8|16|32|64)_t)\s*\*(?:\s*const)?\s*$"
)
_PROMPT = re.compile(rb"\(gdb\) ?\r?\n")


@dataclass
class GdbSession:
    gdb: str
    binary: Path
    args: list[str] = field(default_factory=list)
    launch: list[str] | None = None
    proc: subprocess.Popen[bytes] | None = None
    _q: queue.Queue[bytes | None] = field(default_factory=queue.Queue, repr=False)
    _buf: bytearray = field(default_factory=bytearray, repr=False)  # read, not yet consumed
    _token: int = 0
    inferior_out: list[str] = field(default_factory=list)
    # The program writes to its own file, so nothing on GDB's pipe is its output.
    relayed: bool = field(default=False, init=False)
    stderr_tail: bytes = field(default=b"", repr=False)  # the end of the program's stderr
    _err_thread: threading.Thread | None = field(default=None, init=False, repr=False)
    env: dict[str, str] | None = None
    launched: bool = field(default=False, init=False)  # the program has been started
    banner: str = field(default="", init=False, repr=False)  # what came before the first prompt
    load_error: str = field(default="", init=False, repr=False)  # why the program was not loaded
    _startup_err: bytes = field(default=b"", init=False, repr=False)  # the debugger's own messages
    ready: dict[str, dict[str, Any]] = field(default_factory=dict, repr=False)  # see prefetch
    moves: int = field(default=0, init=False)  # times the program has been run on
    ahead_answers: list[dict[str, Any]] = field(default_factory=list, repr=False)  # see resume
    record_until: float | None = None  # ``time.monotonic``; a wait that reaches it raises RecordingSpent
    inferior_pid: int | None = field(default=None, init=False)
    running: bool = field(default=False, init=False)  # the program is running, as the debugger last said
    interrupts: int = field(default=0, init=False)  # stops asked for that may not have been seen yet
    last_stopped: dict[str, Any] | None = field(default=None, init=False, repr=False)
    ended: list[dict[str, Any]] = field(default_factory=list, repr=False)  # the records of the program's exit

    def start(self) -> None:
        # No argument with a space in it: MSYS2's gdb.exe is a launcher that
        # passes its arguments on unquoted.
        argv = self.launch or [self.gdb, "--interpreter=mi", "--nx", "-q"]
        self.proc = spawn(
            argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=0,
            env=self.env,
        )
        threading.Thread(target=self._reader, daemon=True).start()
        self._err_thread = threading.Thread(target=self._forward_stderr, daemon=True)
        self._err_thread.start()
        self.banner = self._wait_prompt(timeout=8)
        if not self.launch:
            # No auto-load, set before the program is loaded: a GDB built with
            # Python would load the libstdc++ pretty printers and change the form
            # of every value read, and it would run scripts found beside the binary.
            self.cmd("-gdb-set auto-load off")
            loaded = self.cmd(f"-file-exec-and-symbols {_mi_quote(Path(self.binary).as_posix())}", timeout=60.0,
                              encoding=FILE_NAME_ENCODING)
            self.load_error = last_error(loaded) or ""

    def startup_complaints(self) -> str:
        """What GDB reported while starting: why it could not load the program, for one."""
        told = [json.loads(f'"{m}"') for m in re.findall(r'^&"((?:[^"\\]|\\.)*)"\s*$', self.banner, re.M)]
        said = self._startup_err.decode("utf-8", errors="replace") + "".join(told)
        return f"{said.strip()}\n{self.load_error}".strip()

    def _reader(self) -> None:
        assert self.proc is not None and self.proc.stdout is not None
        while True:
            chunk = self.proc.stdout.read(65536)  # unbuffered: returns what is there
            if not chunk:
                self._q.put(None)
                break
            self._q.put(chunk)

    def _forward_stderr(self) -> None:
        """The debuggee inherits GDB's stderr handle; pass its bytes through as stderr."""
        assert self.proc is not None and self.proc.stderr is not None
        while True:
            chunk = self.proc.stderr.read(4096)
            if not chunk:
                break
            if not self.launched:
                # Not the program's: a Python-enabled GDB warns while starting, for one.
                self._startup_err = (self._startup_err + chunk)[-4096:]
                continue
            self.stderr_tail = (self.stderr_tail + chunk)[-4096:]
            _write_stderr(chunk)
            _note_output("stderr", chunk)

    def _wait_prompt(self, timeout: float = 5.0, *, whole: bool = False) -> str:
        """Everything up to and including the next prompt; later output stays buffered.

        When none comes in time, what was read is handed over, or with ``whole`` kept.
        """
        end = time.time() + timeout
        scanned = 0
        while True:
            hit = _PROMPT.search(self._buf, max(0, scanned - 8))
            if hit:
                cut = hit.end()
                break
            scanned = len(self._buf)
            remaining = end - time.time()
            if self.record_until is not None:
                left = self.record_until - time.monotonic()
                if left <= 0:
                    raise RecordingSpent
                remaining = min(remaining, left) if remaining > 0 else remaining
            if remaining <= 0:
                cut = 0 if whole else len(self._buf)
                break
            try:
                item = self._q.get(timeout=max(0.01, remaining))
            except queue.Empty:
                continue
            if item is None:
                cut = len(self._buf)
                break
            self._buf += item
        out = self._buf[:cut].decode("utf-8", "replace")
        del self._buf[:cut]
        return out

    def cmd(self, command: str, *, running: bool = False, timeout: float = 8.0,
            encoding: str = "utf-8") -> list[dict[str, Any]]:
        """Send an MI command. If ``running``, wait for *stopped or ^error after the prompt."""
        if running:
            self.ready.clear()  # the program moves, so earlier answers are stale
            self.moves += 1
        assert self.proc is not None and self.proc.stdin is not None
        if command.startswith("-exec-run"):
            self.launched = True
        self._token += 1
        token = str(self._token)
        line = f"{token}{command}\n"
        self.proc.stdin.write(line.encode(encoding, "replace"))
        self.proc.stdin.flush()
        blob = self._wait_prompt(timeout=timeout)
        recs, leftover = self._split(blob)
        # ^running is often followed by a prompt, then *stopped arrives after it.
        try:
            if running and not _has_stop_or_error(recs):
                more = self._wait_prompt(timeout=timeout)
                recs2, leftover2 = self._split(more)
                recs.extend(recs2)
                leftover.extend(leftover2)
        finally:  # what was read holds the program's output, however the wait ends
            self._emit_inferior(recs, leftover)
        return recs

    def resume(self, command: str, queries: list[str], timeout: float = 8.0,
               ahead: list[str] | None = None) -> list[dict[str, Any]]:
        """Run the program on, with the next stop's read-only queries queued behind.

        GDB runs commands in order, so each query is answered at the new stop, as if
        it had been sent after it. Sent apart, each would wait for the debugger's
        next look at its input pipe (about 15 ms on Windows). Returns only the
        records of ``command``; the answers wait in ``ready``. The read-only
        commands in ``ahead`` are answered before the program moves, into
        ``ahead_answers``.
        """
        self.ready.clear()
        self.moves += 1
        before = len(ahead or [])
        assert self.proc is not None and self.proc.stdin is not None
        lines = []
        for one in (*(ahead or []), command, *queries):
            self._token += 1
            lines.append(f"{self._token}{one}\n")
        self.proc.stdin.write("".join(lines).encode("utf-8"))
        self.proc.stdin.flush()
        records: list[dict[str, Any]] = []
        answers: list[dict[str, Any]] = []  # the result records, one per command
        leftover: list[str] = []
        silent = 0
        try:
            while silent < 2:
                stopped = last_stop(records) is not None or (
                    len(answers) > before and answers[before].get("cls") == "error")
                if stopped and len(answers) > before + len(queries):
                    break
                blob = self._wait_prompt(timeout=timeout)
                silent = 0 if blob else silent + 1
                recs, rest = self._split(blob)
                leftover.extend(rest)
                for record in recs:
                    if record.get("kind") == "^":
                        answers.append(record)
                        if len(answers) == before + 1:
                            records.append(record)
                    else:
                        records.append(record)
        finally:  # what was read holds the program's output, however the wait ends
            self._emit_inferior(records, leftover)
        self.ahead_answers = answers[:before]
        if len(answers) > before + len(queries):
            self.ready = dict(zip(queries, answers[before + 1:]))
        return records

    def prefetch(self, commands: list[str], timeout: float = 8.0) -> None:
        """Send read-only MI commands in one write; the answers wait in ``ready``.

        Windows GDB sleeps a timer tick (15 ms) whenever it finds its input pipe
        empty, so a query sent alone costs about 100 times what it costs queued.
        """
        commands = [command for command in commands if command not in self.ready]
        if not commands:
            return
        assert self.proc is not None and self.proc.stdin is not None
        lines = []
        for command in commands:
            self._token += 1
            lines.append(f"{self._token}{command}\n")
        self.proc.stdin.write("".join(lines).encode("utf-8"))
        self.proc.stdin.flush()
        results: list[dict[str, Any]] = []
        while len(results) < len(commands):
            blob = self._wait_prompt(timeout=timeout)
            if not blob:
                return  # the debugger stopped answering; the next command reports it
            recs, leftover = self._split(blob)
            self._emit_inferior(recs, leftover)
            results += [r for r in recs if r.get("kind") == "^"]
        self.ready.update(zip(commands, results))

    def cmd_many(self, commands: list[str], *, timeout: float = 8.0) -> list[list[dict[str, Any]]]:
        """Send independent non-running MI commands in one write.

        Each is answered exactly as ``cmd`` would answer it, in order: the list
        holds, per command, the records up to and including its result. Sent one
        by one, each waits for Windows GDB's next look at its input pipe (about
        15 ms), which is most of the start-up time of a small program.
        """
        if not commands:
            return []
        assert self.proc is not None and self.proc.stdin is not None
        lines = []
        for command in commands:
            self._token += 1
            lines.append(f"{self._token}{command}\n")
        self.proc.stdin.write("".join(lines).encode("utf-8", "replace"))
        self.proc.stdin.flush()
        groups: list[list[dict[str, Any]]] = []
        current: list[dict[str, Any]] = []
        while len(groups) < len(commands):
            blob = self._wait_prompt(timeout=timeout)
            if not blob:
                break  # the debugger stopped answering; the next command reports it
            recs, leftover = self._split(blob)
            self._emit_inferior(recs, leftover)
            for record in recs:
                if record.get("kind") == "prompt":
                    continue  # the prompt between two answers belongs to neither
                current.append(record)
                if record.get("kind") == "^":
                    groups.append(current)
                    current = []
        if current and len(groups) < len(commands):
            groups.append(current)
        while len(groups) < len(commands):
            groups.append([])
        return groups

    def cli(self, command: str, *, running: bool = False, timeout: float = 8.0,
            encoding: str = "utf-8") -> list[dict[str, Any]]:
        """Send a GDB CLI command (needed on GDB 7.6, which lacks some MI catch commands)."""
        if command == "run" or command.startswith("run "):
            self.launched = True
        if running:
            self.ready.clear()  # the program moves, so earlier answers are stale
        assert self.proc is not None and self.proc.stdin is not None
        if "\n" in command or "\r" in command:  # a second line would be run as a second command
            raise ValueError("a debugger command cannot contain a line break")
        self.proc.stdin.write((command + "\n").encode(encoding, "replace"))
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

    def _send(self, command: str) -> str:
        assert self.proc is not None and self.proc.stdin is not None
        self._token += 1
        self.proc.stdin.write(f"{self._token}{command}\n".encode("utf-8"))
        self.proc.stdin.flush()
        return str(self._token)

    def _read_some(self) -> list[dict[str, Any]]:
        """The records of the next whole answer, if one comes within a moment."""
        recs, leftover = self._split(self._wait_prompt(timeout=0.1, whole=True))
        self._emit_inferior(recs, leftover)
        return recs

    def _gone(self) -> bool:
        return self.proc is None or (self.proc.poll() is not None and self._q.empty())

    def resync(self, until: float | None) -> bool:
        """After a wait was abandoned: read up to the answer of a marker command.

        Everything asked before is answered first, so no later command can be
        given an earlier answer. A program that is still running is interrupted.
        False when ``until`` passes, or the debugger is gone.
        """
        self.ready.clear()
        try:
            token = self._send("-data-evaluate-expression 1")
        except OSError:
            return False
        interrupt_at = time.monotonic() + 0.3
        while True:
            if any(r.get("kind") == "^" and r.get("token") == token for r in self._read_some()):
                return True
            now = time.monotonic()
            if self._gone() or (until is not None and now >= until):
                return False
            if self.running and now >= interrupt_at and self.inferior_pid is not None:
                if interrupt_process(self.inferior_pid):
                    self.interrupts += 1
                interrupt_at = now + 2.0

    def continue_until_stop(self, command: str, until: float | None) -> list[dict[str, Any]] | None:
        """Resume and wait for the next stop, however long the program takes.

        None when ``until`` passes first.
        """
        self.ready.clear()
        try:
            token = self._send(command)
        except OSError:
            return []
        records: list[dict[str, Any]] = []
        while True:
            records += self._read_some()
            if last_stop(records) is not None or any(
                    r.get("kind") == "^" and r.get("token") == token and r.get("cls") == "error" for r in records):
                return records
            if self._gone():
                return records
            if until is not None and time.monotonic() >= until:
                return None

    def _follow(self, record: dict[str, Any]) -> None:
        """What a record says about the program: its process, whether it runs, how it ended."""
        kind, cls = record.get("kind"), record.get("cls")
        results = record.get("results") or {}
        if kind == "=" and cls == "thread-group-started":
            pid = str(results.get("pid") or "")
            self.inferior_pid = int(pid) if pid.isdigit() else None
        elif kind == "=" and cls == "thread-group-exited":
            self.running = False
            self.inferior_pid = None
            self.ended.append(record)
        elif kind == "*" and cls == "running":
            self.running = True
        elif kind == "*" and cls == "stopped":
            self.running = False
            self.last_stopped = record
            if str(results.get("reason") or "").startswith("exited"):
                self.ended.append(record)

    def _split(self, blob: str) -> tuple[list[dict[str, Any]], list[str]]:
        recs: list[dict[str, Any]] = []
        leftover: list[str] = []
        for line in blob.split("\n"):
            # A carriage return is the program's when the line is its output.
            end = "\r" if line.endswith("\r") else ""
            segments = _GLUED_ASYNC.split(line.rstrip("\r"))
            digits = _OUTPUT_DIGITS.match(segments[0])
            if digits:
                segments[:1] = [digits.group(1), segments[0][digits.end():]]
            for position, s in enumerate(segments):
                if position < len(segments) - 1 and not _MI_LINE.match(s):
                    s += _NO_NEWLINE  # the record shared its line, so there was none
                if not s:
                    continue
                if _MI_LINE.match(s):
                    rec = parse_mi_record(s)
                    if rec:
                        self._follow(rec)
                        recs.append(rec)
                    else:
                        leftover.append(s + end)
                else:
                    # A line that ends in a debugger record ends with its CR too.
                    record_last = any(m.end() == len(s) for m in _GLUED_STREAM.finditer(s))
                    leftover.append(s + end if position == len(segments) - 1 and not record_last else s)
        return recs, leftover

    def _write_program_bytes(self, data: bytes) -> None:
        sys.stdout.flush()
        out = getattr(sys.stdout, "buffer", None)
        if out is None:
            sys.stdout.write(data.decode("utf-8", "replace"))
        else:
            out.write(data)
        sys.stdout.flush()
        _note_output("stdout", data)

    def _write_program(self, text: str) -> None:
        """The program's output, unchanged: as bytes, so no newline is translated."""
        sys.stdout.flush()
        out = getattr(sys.stdout, "buffer", None)
        if out is None:
            sys.stdout.write(text)
        else:
            out.write(text.encode("utf-8"))
        sys.stdout.flush()
        self.inferior_out.append(text)
        _note_output("stdout", text)

    def _emit_inferior(self, recs: list[dict[str, Any]], leftover: list[str]) -> None:
        if self.relayed:
            return
        for rec in recs:
            if rec.get("kind") == "@" and rec.get("text"):
                self._write_program(str(rec["text"]))
            if rec.get("kind") == "=" and rec.get("cls") == "message":
                # netcoredbg emits C# Console output as =message, a bare
                # newline among them.
                text = str((rec.get("results") or {}).get("text") or "")
                if text and not (text.strip() and _debugger_note(text)):
                    self._write_program(text)
        for line in leftover:
            text = program_text(line)
            if text:
                self._write_program(text)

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
            kill_tree(self.proc)
        except OSError:
            pass
        try:
            self.proc.wait(timeout=2)
        except subprocess.TimeoutExpired:  # the recording is already read; the tree was killed above
            pass
        if self._err_thread is not None:
            self._err_thread.join(2.0)  # the program's last stderr bytes
        if not self.launched and self._startup_err:
            _write_stderr(self._startup_err)  # it never ran: these explain why
            self._startup_err = b""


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


def _breakpoint_answer(recs: list[dict[str, Any]]) -> str:
    """What -break-insert replied: where it landed, or why it did not."""
    for r in recs:
        bkpt = (r.get("results") or {}).get("bkpt")
        if isinstance(bkpt, dict):
            return f"set at {bkpt.get('addr') or 'unknown address'}"
    return (last_error(recs) or "no reply")[:160]


# A line holding this many statements is a program packed together, not a line or two of setup.
DENSE_LINE = 8


def statements_on(line: str) -> int:
    """How many statements end on ``line``: the semicolons outside brackets, strings and comments."""
    depth = count = 0
    for char in _code(line):
        depth += 1 if char in "([" else -1 if char in ")]" else 0
        count += char == ";" and depth <= 0
    return count


_GROWS_OR_SHRINKS = re.compile(
    r"(?<![\w.>])([A-Za-z_]\w*)\s*\.\s*(?:push|pop|push_back|pop_back|push_front|pop_front|emplace|emplace_back|insert|erase)\s*\(")


def rewritten_on(line: str) -> str | None:
    """A variable or container that two statements of ``line`` both change: what it held in between
    is never seen. A member or element is left out, since the next one may belong to another object."""
    code = _code(line)
    depth = start = 0
    changed: set[str] = set()
    for i, char in enumerate(code):
        depth += 1 if char in "([" else -1 if char in ")]" else 0
        if char != ";" or depth > 0:
            continue
        statement, start = code[start:i].strip(" \t{}"), i + 1
        if re.match(r"(?:else|case|default)\b", statement):
            continue  # an alternative to the statement before, not a step after it
        here = {name for name in names_written(statement) if re.search(rf"(?<![\w.>]){name}\b", statement)}
        here.update(_GROWS_OR_SHRINKS.findall(statement))
        if both := sorted(changed & here):
            return both[0]
        changed |= here
    return None


def packed_lines(src_lines: list[str], stepped: set[int]) -> list[str]:
    """What to say about the lines the run stepped on that hold more than one step can show."""
    said = []
    for number in sorted(stepped):
        line = src_lines[number - 1] if 1 <= number <= len(src_lines) else ""
        held, twice = statements_on(line), rewritten_on(line)
        if held >= DENSE_LINE or twice:
            why = f"holds {held} statements" if held >= DENSE_LINE else f"changes {twice} more than once"
            said.append(f"line {number} {why}; it is recorded as one step, so what "
                        "the program held in between is not shown")
    return said


def session_result(outcome: str, exit_code: int, events: list[dict[str, Any]]) -> tuple[str, bool]:
    """A debugger error is not a successful recording.

    The C adapter's ``gap{reason: unsupported}`` documents a language limit and
    stays complete. A truncated recording or a ``gdb_error`` / ``tracer_error``
    diagnostic does not.
    """
    # Every gap means something was not recorded, except the documented note
    # that C has no language exceptions.
    truncated = any(
        e.get("k") == "gap" and (e.get("reason"), e.get("scope", "events")) != ("unsupported", "events")
        for e in events
    )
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


# NTSTATUS values as signed exit codes, which is how Windows ends such a process.
_WINDOWS_FAULTS = {"SIGSEGV": -1073741819, "SIGFPE": -1073741676, "SIGILL": -1073741795, "SIGABRT": 3}


def _signal_status(name: str) -> int:
    """The exit status an untraced run reports for a fatal signal."""
    if os.name == "nt":
        return _WINDOWS_FAULTS.get(name, 1)
    number = getattr(signal, name, None)
    # Negative, as subprocess reports it: the CLI ends itself by the same signal.
    return -int(number) if number is not None else 1


def _runtime_would_resume(code: int | None, flags: int | None) -> bool:
    """Whether the program's own C runtime would have resumed this exception.

    MinGW's top-level filter continues any continuable libgcc exception, after
    which an uncaught C++ throw goes on to std::terminate. Windows does not call
    that filter under a debugger (mingw-w64 ``crtexe.c``,
    ``cpp_unhandled_exception_filter``).
    """
    return code is not None and flags is not None and code & 0x20FFFFFF == 0x20474343 and not flags & 1


def _exception_field(sess: "GdbSession", field: str) -> int | None:
    records = sess.cmd(f'-data-evaluate-expression "(unsigned)$_siginfo.{field}"')
    for record in records:
        value = str((record.get("results") or {}).get("value") or "")
        if value.isdigit():
            return int(value)
    return None


def _fatal_status(name: str, fault: int | None, exit_code: int) -> int:
    """The status of a run that the fault ``name`` ended.

    On Windows that is the exception's NTSTATUS. Some GDBs give it when the
    process exits and others only at the fault, as ``fault``.
    """
    if os.name == "nt":
        for status in (fault, exit_code & 0xFFFFFFFF):
            if status is not None and status >= 0xC0000000:
                return status - (1 << 32)
    return _signal_status(name)


def _exit_from(recs: list[dict[str, Any]]) -> int | None:
    # Prefer an explicit exit-code / normal exit. A bare thread-group-exited (no
    # code) often arrives with exited-signalled — do not treat that as status 0
    # before the signalled stop is seen. exited-signalled itself has no numeric
    # code here; callers map signal-name via _fatal_status.
    bare_group_exit = False
    for r in recs:
        if r.get("kind") == "=" and r.get("cls") == "thread-group-exited":
            code = _parse_exit_code((r.get("results") or {}).get("exit-code"))
            if code is not None:
                return code
            bare_group_exit = True
            continue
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
                return None
    if bare_group_exit:
        return 0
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
    _UNRENDERED.clear()  # what an earlier run could not decode is not this run's gap
    src_text = source.read_text(encoding="utf-8", errors="replace")
    user_files = {_norm_path(str(source.resolve()))}
    log = EventLog()
    caps = ["frames", "lines", "var.set", "obj.mut:reconstructed"]
    if exception_kind is None and catch_exceptions:
        exception_kind = "cpp"
    if catch_exceptions or exception_kind:
        caps.append("exceptions")
    if lang in {"c", "cpp"}:
        caps.append("loc:statement")  # stores carry the line that ran, not the next stop
    log.add("session", "observed", {
        "schema": "algoverse.ir",
        "version": "1.0",
        "session": str(uuid.uuid4()),
        "created": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
        "producer": {
            "lang": lang,
            "runtime": runtime,
            "adapter": adapter,
            "adapter_version": "0.2.0b2",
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
    global _clipped
    _clipped = False
    log.add("lane.start", "observed", {"lane": 0, "kind": "main", "name": "main"})
    if lang in {"c", "cpp"} and (included := unrecorded_includes(source)):
        log.add("gap", "observed", {
            # Not unsupported/events: that pair is C's note and leaves a trace complete.
            "lane": 0, "reason": "unsupported", "scope": "values",
            "detail": "what code in included files does is not recorded line by line: " + ", ".join(included),
        })

    src_lines = src_text.splitlines()
    # Functions defined in this file. Step into those; step over library calls.
    user_fns = set(re.findall(r"(?m)^[ \t]*(?:[\w:<>,\*&]+\s+)+([A-Za-z_]\w*)\s*\(", src_text))
    if lang == "cpp":
        user_fns |= set(re.findall(
            r"[{};][ \t]*(?:[\w:<>,\*&]+[\s\*&]+)+([A-Za-z_]\w*)\s*\([^;{}()]*\)\s*"
            r"(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?\{", src_text))
    user_fns -= {"if", "for", "while", "switch", "return", "catch"}
    # Names bound to lambdas or std::function: calling one runs user code.
    lambda_names = set(re.findall(r"(?:\bauto|\bfunction\s*<[^;=]*>)\s*&?\s*([A-Za-z_]\w*)\s*(?:=\s*\[|;)", src_text))
    user_fns |= lambda_names
    # Any overloaded operator too: ``a + b`` calls user code and names no function.
    cxx_callbacks = lang == "cpp" and re.search(r"\[[^\]\n]*\]\s*\(|\boperator\b", src_text) is not None
    # A destructor runs on a line that names no call, so every line is stepped
    # into and a return is never finished over.
    cxx_destructors = lang == "cpp" and re.search(r"~\w+\s*\(\s*\)[^;{=]*\{", src_text) is not None
    # So does a constructor (``new Node``, ``Node n{1}``, ``Node all[3]``): one with code of its own
    # has every line stepped too.
    ctor_lines = sorted(constructor_lines(src_lines, user_fns)) if lang == "cpp" else []
    rust_ends = rust_fn_end_lines(src_text) if lang == "rust" else {}
    callables = find_callables(src_text) if lang == "cpp" else []
    global _CAPTURE
    _CAPTURE = OutputCapture()
    sess = GdbSession(gdb=gdb, binary=binary, args=argv)
    outcome = "return"
    exit_code = 0
    uncaught = False
    aborted = False  # the program called ``abort``
    frames_open: dict[str, int] = {}
    pending_return: dict[str, Any] = {}
    # A human typing at cin can sit on one step for a long time. A file or a
    # pipe is already complete, so a stuck step is still a hang.
    from . import stdin_is_console

    interactive = stdin_path is None and stdin_is_console()
    run_timeout = 3600.0 if interactive else 15.0
    # A regular file on modern GDB is `run < file`, so the program's stdout
    # stays on the MI pipe. Old Windows GDB ignores that redirect.
    tty_file = stdin_path is not None and sys.platform == "win32" and _gdb_major(gdb) < 8
    tty_copy: Path | None = None
    tty_prefix = b""
    bridge: _WindowsConsoleBridge | None = None
    relay: _OutputRelay | None = None
    timed_out = False  # read after the run, however early it stopped
    refused = ""  # likewise
    limits = Limits.from_environment()
    if limits.timeout:
        run_timeout = max(run_timeout, limits.timeout)  # a long step is not a hang before the limit
    try:
        sess.start()
        # Sent in one write (each alone waits about 15 ms on Windows). Older GDB
        # ignores unknown set commands with an error; that is fine.
        setup = sess.cmd_many([
            "-gdb-set confirm off",
            "-gdb-set pagination off",
            "-gdb-set style enabled off",  # no ANSI codes in errors or values
            # A shell wrapper (the Windows default) can exit before the inferior
            # exists; the next step then fails with "The program is not being run."
            "-gdb-set startup-with-shell off",
            "-gdb-set new-console off",
            f"-gdb-set print elements {MAX_ITEMS}",
            "-gdb-set print repeats 0",
            # Every byte outside ASCII prints as an escape, to be decoded here: a console
            # code page would print some of them as they are, and convert others.
            *(["-gdb-set target-charset ASCII"] if lang in {"c", "cpp"} else []),
            # Observation must never run the program's code: an inferior call
            # (``m[k]`` on a std::map inserts, a user operator[] counts, a getter
            # allocates) would change what the program does. GDB then refuses the
            # expression, and the tracer records a gap instead.
            "-gdb-set may-call-functions off",
            "-gdb-show may-call-functions",
        ])
        if not _calls_refused(setup[-1] if setup else []):
            # Never trace with a debugger that could run the program's code.
            answered = bool(setup and setup[-1])
            _write_stderr((
                (f"ERROR this GDB ({gdb}) does not report may-call-functions off; use GDB 8 or newer (the toolchain GDB)"
                 if answered else "ERROR the debugger did not answer while it was being set up")
                + ", so tracing could change what the program does\n").encode("utf-8"))
            return 2
        if env:
            for k, v in env.items():
                sess.cli(f"set environment {k}={v}")
        if argv:
            # Spaces in args are rare in our fixtures; quote each.
            quoted = " ".join(_mi_quote(a) for a in argv)
            # A Windows program reads argv in the system code page, as it does file names.
            sess.cmd(f"-exec-arguments {quoted}", encoding=FILE_NAME_ENCODING)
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
        entry_breakpoints: set[str] = set()
        entry_said, first_stop = ["not set"], "not run"  # for a recording without one line

        def mark_entry(records: list[dict[str, Any]]) -> None:
            for rec in records:
                bkpt = (rec.get("results") or {}).get("bkpt")
                if isinstance(bkpt, dict) and bkpt.get("number"):
                    entry_breakpoints.add(str(bkpt["number"]))

        # Every entry breakpoint is independent of the others, so they are sent
        # in one write, in this order: callable lines, function entries, constructors, program entry.
        # A constructor with code is run by lines that do not name it (``emplace_back``,
        # ``make_unique``, ``return k;``), so only a breakpoint of its own finds every run. By line:
        # GDB finds no constructor of a class declared inside a function by its name.
        callable_bodies = list(callables) if lang == "cpp" else []
        entry_fns = sorted(user_fns - lambda_names - {"main"}) if lang in {"c", "cpp"} else []
        inserts = [f"-break-insert {_mi_quote(f'{source.name}:{body.first}')}" for body in callable_bodies]
        inserts += [f"-break-insert --source {_mi_quote(source.name)} --function {fn}" for fn in entry_fns]
        inserts += [f"-break-insert {_mi_quote(f'{source.name}:{line}')}" for line in ctor_lines]
        inserts.append(f"-break-insert {_mi_quote(entry)}")
        replies = sess.cmd_many(inserts)
        for body, records in zip(callable_bodies, replies):
            mark_entry(records)
            if not body.is_lambda:
                continue
            # A lambda's line also belongs to the function around it, and
            # that location can sit on a caller's resume address, where it
            # stops ``finish`` before the returned value is reported.
            for rec in records:
                bkpt = (rec.get("results") or {}).get("bkpt")
                places = bkpt.get("locations") if isinstance(bkpt, dict) else None
                for place in places or []:
                    if not re.search(r"lambda|operator\s*\(\)", str(place.get("func") or "")):
                        sess.cmd(f"-break-disable {place.get('number')}")
        # Do not step into the C++ standard library. Those frames are not the
        # algorithm, and printing them on every line dominates the trace.
        for pat in ("^std::", "^__gnu_cxx::", "^__cxxabiv1::"):
            sess.cli(f"skip -rfunction {pat}")
        for records in replies[len(callable_bodies) + len(entry_fns):-1]:
            mark_entry(records)
        entry_points: set[str] = set()
        for fn_name, inserted in zip(entry_fns, replies[len(callable_bodies):]):
            if any(r.get("kind") == "^" and r.get("cls") == "done" for r in inserted):
                entry_points.add(fn_name)
                mark_entry(inserted)
        recs = replies[-1]
        entry_said = [_breakpoint_answer(recs), *([sess.load_error] if sess.load_error else [])]
        if last_error(recs):
            # Fall back to an unquoted insert or the C ABI main.
            recs = sess.cmd(f"-break-insert {entry}")
            entry_said.append(_breakpoint_answer(recs))
            if last_error(recs) and entry != "main":
                entry_said.append(_breakpoint_answer(sess.cmd("-break-insert main")))
        # Both limits count from the program's start: compiling and loading it take none of its time.
        started = time.monotonic()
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
            # GDB starts the inferior in a new session, which has no controlling
            # terminal, so "/dev/tty" cannot be opened there (ENXIO). Name the device.
            try:
                tty_path = getattr(os, "ttyname")(sys.stdin.fileno())  # not on Windows
            except (OSError, ValueError, AttributeError):
                tty_path = "/dev/tty"
            sess.cli(f"set inferior-tty {tty_path}")
            recs = sess.cmd("-exec-run", running=True, timeout=run_timeout)
        elif tty_file and stdin_path is not None:
            # Same handle is stdin and stdout, so this is a private copy.
            tty_copy, tty_prefix = _private_tty_copy(stdin_path)
            device = tty_copy.as_posix()
            quoted = f'"{device}"' if " " in device else device
            sess.cli(f"set inferior-tty {quoted}")
            recs = sess.cmd("-exec-run", running=True, timeout=run_timeout)
        elif not tty_file and (stdin_path is not None or not (sys.platform == "win32" and _gdb_major(gdb) < 8)):
            # Stdout goes to a file of its own: on GDB's pipe it cannot be told
            # apart from the debugger's messages.
            relay = _OutputRelay(sess)
            redirects = f'> {_redirect_path(relay.path)}'
            if stdin_path is not None:
                redirects = f'< {_redirect_path(stdin_path)} {redirects}'
            sess.cli("set startup-with-shell on")
            sess.relayed = True
            # ``run`` replaces the argument list, so the arguments go with it.
            recs = sess.cli(f"run {_run_arguments(argv)}{redirects}", running=True, timeout=run_timeout,
                            encoding=FILE_NAME_ENCODING)
        else:
            recs = sess.cmd("-exec-run", running=True, timeout=run_timeout)
        code = _exit_from(recs)
        first_stop = _stop_reason(last_stop(recs)) or "none"
        exited_immediately = False
        gdb_failed = False
        gdb_detail = ""
        refused = ""  # why the debugger never ran the program
        if code is not None and _stop_reason(last_stop(recs)).startswith("exited"):
            exit_code = code
            exited_immediately = True
            recs = []
        elif not last_stop(recs):
            died = last_error(recs)
            gdb_failed = True
            gdb_detail = died or "inferior produced no stop after run"
            if died:
                said = sess.startup_complaints()
                refused = f"{said}\n{died}" if said else died
                gdb_detail = refused
            log.add("diag", "observed", {
                "level": "error",
                "code": "gdb_error",
                "message": gdb_detail,
                "component": "adapter",
                "data": {"category": "runtime", "certainty": "confirmed"},
            })
        frames_open = {}  # key -> fr
        next_fr = 1
        last_user_stack: list[str] = []
        last_line_at: dict[int, int] = {}
        written: dict[int, set[str]] = {}
        # C/C++: where each local is in scope, what a line has certainly written, and what
        # an uninitialised local held when first seen, which is not a value of the program.
        scopes = Scopes(src_text) if lang in {"c", "cpp"} else None
        sure: dict[int, set[str]] = {}
        blank: dict[tuple[int, str, int], str] = {}
        # C/C++: identifiers on the lines each frame has finished. A local that no
        # finished line names has not been constructed; reading it invents data.
        ran: dict[int, set[str]] = {}
        scope = [""]  # the function whose frame is being read
        ill_typed: set[tuple[str, str]] = set()
        # Queries made at the current stop, and at each place what its last visit
        # made: a line asks for the same things every time it is reached.
        asked: dict[str, str | None] = {}  # an ordered set of this stop's commands
        history: dict[tuple[str, str], dict[str, str | None]] = {}
        follows: dict[tuple[str, str], tuple[str, str]] = {}  # the place reached after each, last time
        place_now: list[tuple[str, str] | None] = [None]
        memo = ReadMemo()  # answers reused while the memory behind them is unchanged
        never_read: set[tuple[int, str]] = set()  # standard containers no stop could read
        named: dict[tuple[int, str], int] = {}  # (frame, or 0 for a global, name) -> the container recorded for it
        named_as: dict[tuple[int, str], str] = {}  # ... and the type it was declared with then
        lost: dict[tuple[int, str], int] = {}  # names whose recorded container cannot be read now
        reported_shadows: set[str] = set()
        previous_line = [""]  # the source line of the last user stop
        unwinding = [False]  # an exception was thrown and has not been caught
        user_finish = [False]  # the last resume was a ``finish`` of a user frame
        handles_skipped = [False]
        untracked_release = [False]
        user_globals: list[tuple[str, str, str]] = []  # (name, type, expression)
        globals_listed = [False]
        listing = "-stack-list-variables --simple-values"
        declared: dict[str, list[int]] = {}

        def constructed(fr_id: int, name: str, line: int) -> bool:
            if name not in ran.get(fr_id, ()):
                return False
            if name not in declared:
                declared[name] = declaration_lines(src_lines, name)
            # A loop body's local is listed again before its next construction,
            # still holding what the destroyed object left behind.
            start = function_start(src_lines, scope[0], line)
            own = [n for n in declared[name] if n >= start]
            return not own or line > own[0]
        def declaring(name: str, line: int) -> bool:
            """Whether ``line`` declares ``name``, so a stop on it can find no value yet."""
            if line in declared.get(name, ()):
                return True
            # A range-for header declares its variable again on every turn.
            text = src_lines[line - 1] if 0 < line <= len(src_lines) else ""
            return bool(re.search(rf"\bfor\s*\([^;]*\b{re.escape(name)}\b[^;:]*:(?!:)", text))

        objects: dict[str, Any] = {}  # key -> {oid, items}, or what a plain name last showed
        next_oid = 1
        # C++: storage address of each observed container -> its key in
        # ``objects``, so a reference parameter shares the caller's object.
        places = Places()
        addressed: dict[Any, str] = {}  # key -> its type, once its address is known
        aliases_of: dict[str, str] = {}
        bound_aliases: dict[tuple[int, str], int] = {}
        untracked_array = [False]
        stack_top: dict[int, int] = {}  # fr -> its stack pointer while it runs
        pending_return = {}
        return_candidate: tuple[str, Any] | None = None
        raised = False
        handled = False

        def innermost_visible(name: str, line: int) -> bool | None:
            """Whether the first ``name`` GDB lists is the one the program sees at ``line``.

            GDB lists a block's variables before their declarations run. That only
            misleads when a variable not yet declared sits deeper than every declared one.
            """
            start = function_start(src_lines, scope[0], line)
            # At the start of a statement or a ``for`` header, possibly after other declarators.
            declares = re.compile(
                rf"(?:^\s*|\bfor\s*\(\s*|[{{;]\s*)(?:(?:const|static|unsigned|signed|long|struct)\s+)*"
                rf"(?!return\b|else\b|delete\b|case\b|goto\b)[A-Za-z_][\w:]*(?:\s*<[^;()]*>)?(?:\s*[*&]+\s*|\s+)"
                rf"(?:[^;(){{}}]*,\s*)?{re.escape(name)}\s*(?:=(?!=)|;|:(?!:)|\[|,|\{{)"
            )
            own = {n for n in range(start, len(src_lines) + 1) if declares.search(src_lines[n - 1])}
            if scopes is not None:  # the forms the pattern misses, such as ``auto [r, c]``
                own.update(scopes.declared_lines(name, line))

            def depth(n: int) -> int:
                before = "\n".join(src_lines[start - 1:n - 1])
                header = bool(re.search(rf"\bfor\s*\([^;:)]*\b{re.escape(name)}\b", src_lines[n - 1]))
                return before.count("{") - before.count("}") + header

            declared_depths = [depth(n) for n in own if n < line]
            if not declared_depths:
                return None
            return all(depth(n) < max(declared_depths) for n in own if n >= line)

        jumped_from: dict[int, int | None] = {}  # frame -> the line it was on before its closing brace

        def in_scope(fr_id: int, variables: list[dict[str, Any]], line: int, came_from: int | None,
                     turn: bool) -> list[dict[str, Any]]:
            """The listed variables that exist on ``line``; an unwritten one is not marked written."""
            if scopes is None:
                return variables
            returning = turn or (came_from is not None and came_from > line)
            closing = scopes.closes_body(line)
            if closing and came_from != line:
                jumped_from[fr_id] = came_from
            kept = []
            for item in variables:
                name = str(item.get("name") or "")
                if str(item.get("arg")) in {"1", "true"}:
                    kept.append(item)
                    continue
                found = scopes.declaration(name, line, returning)
                # A ``return`` jumps to the closing brace: what it passed over was never declared.
                skipped = closing and isinstance(found, Declaration) and (jumped_from.get(fr_id) or found.after) < found.after
                if found is False or skipped:
                    # Not declared here: what its slot holds is left over, and what was
                    # known of an earlier one of this name does not carry over.
                    if came_from != line:  # a call on a loop header returns to the header
                        for seen in (written, ran, sure):
                            seen.get(fr_id, set()).discard(name)
                        for key in [k for k in blank if k[:2] == (fr_id, name)]:
                            del blank[key]
                    continue
                if isinstance(found, Declaration) and not found.initialised:
                    raw = str(item.get("value") or "")
                    if raw == blank.setdefault((fr_id, name, found.after), raw) and name not in sure.get(fr_id, ()):
                        written.get(fr_id, set()).discard(name)
                kept.append(item)
            return kept

        # (frame, name) -> the line declaring the variable recorded under that name; False when
        # none does (an argument that an inner block also declares).
        declared_at: dict[tuple[int, str], int | Literal[False]] = {}

        def declaration_of(name: str, line: int, returning: bool) -> int | Literal[False] | None:
            """Which declaration of ``name`` is in scope on ``line``; None when unknown."""
            assert scopes is not None
            found = scopes.declaration(name, line, returning)
            return found.after if isinstance(found, Declaration) else found

        def forget_local(fr_id: int, name: str) -> bool:
            """Drop what is known of a local. True when the recording holds something under it."""
            held = graph.unbind(fr_id, name)
            for table in (bound_aliases, named, named_as):
                held = table.pop((fr_id, name), None) is not None or held
            own = f"{fr_id}:{name}"
            for key in [k for k in objects if k in {own, f"var:{own}"} or k.startswith((f"{own}[", f"{own}@"))]:
                del objects[key]
                held = True
            return held

        def leave_scopes(fr_id: int, line: int, returning: bool, loc: dict[str, int]) -> None:
            """``var.del`` for each local that ``line`` no longer sees: its scope ended, or an
            inner declaration of the name began. The value that is seen instead is then recorded
            as new, even when it is equal."""
            for key in [k for k in declared_at if k[0] == fr_id]:
                now = declaration_of(key[1], line, returning)
                if now is None or now == declared_at[key]:
                    continue
                del declared_at[key]
                if forget_local(*key):
                    log.add("var.del", "observed", {
                        "lane": 0, "fr": fr_id, "loc": loc, "scope": "local", "name": key[1],
                    })

        # (name, line declaring it) for each variable a stop was already past, and for each one a
        # stop saw: what was passed and never seen is reported when the recording ends.
        passed_unshown: set[tuple[str, int]] = set()
        seen_declared: set[tuple[str, int]] = set()

        def note_passed(ran_line: int, line: int, returning: bool) -> None:
            assert scopes is not None
            for made in scopes.declared_on(ran_line):
                if declaration_of(made.name, line, returning) not in (ran_line, None):
                    passed_unshown.add((made.name, ran_line))

        def rust_declared(name: str, line: int) -> bool:
            """False while every ``let`` of the name is at or below ``line``."""
            if not re.fullmatch(r"\w+", name):
                return True
            lets = [i for i, text in enumerate(src_text.splitlines(), 1)
                    if re.search(rf"\blet\s+(?:mut\s+)?{name}\b", text)]
            return not lets or min(lets) < line

        def declared_return(func: str, line: int) -> str:
            """The return type written before ``func``'s name, for the definition holding ``line``."""
            names = re.findall(r"[A-Za-z_]\w*", func.split("[abi:", 1)[0].split("(", 1)[0].split("<", 1)[0])
            if not names:
                return ""
            start = function_start(src_lines, func, line)
            head = re.search(rf"^(.*?)(?:\b\w+::)?\b{re.escape(names[-1])}\s*\(", src_lines[start - 1])
            text = head[1].strip() if head else ""
            if not text and head and start > 1:
                text = src_lines[start - 2].strip()  # the type on its own line
            text = re.sub(r"^.*[;{}]", "", text)
            return re.sub(r"\b(static|inline|constexpr|virtual|extern|friend)\b", " ", text).strip()

        def returned_value(raw: str, type_text: str) -> Any:
            """A return value read as ``type_text`` says, or None when that cannot be told."""
            if lang in {"c", "cpp"}:
                kind = book.kind(type_text) if type_text else None
                return scalar_value(raw, kind) if kind else None  # never guess the type
            if raw in {"true", "false"}:
                return raw == "true"
            if type_text in {"f32", "f64"}:  # GDB prints 2.0 as ``2``
                return scalar_value(raw, "float")
            parsed = parse_gdb_value(raw)
            return parsed if isinstance(parsed, (int, float)) else None

        def type_of(expr: str) -> str:
            shown = "".join(str(r.get("text") or "") for r in sess.cli(f"whatis {expr}") if r.get("kind") == "~")
            return shown.partition("type = ")[2].strip()

        def compound_return(expr: str, type_text: str, func: str, loc: dict[str, int]) -> dict[str, Any] | None:
            """A returned pointer, string or container as a trace value, or None when it cannot be read."""
            fr = frames_open.get(func, 0)
            bare = re.sub(r"\b(const|volatile)\b", " ", type_text).strip().rstrip("&").strip()
            if bare.endswith("*"):
                raw = evaluate(expr) or ""
                address = re.search(r"0x[0-9a-fA-F]+", raw)
                if address and not int(address[0], 16):
                    return {"t": "none"}
                return graph.pointer(bare[:-1].strip(), address[0], fr, loc) if address else None
            if re.match(r"(std::)?(__cxx11::)?(string$|basic_string<char\b)", bare):
                text = string_text(evaluate(expr) or "")
                return None if text is None else {"t": "str", "v": text}
            if not bare.startswith("std::"):
                return graph.returned_object(bare.removeprefix("struct ").removeprefix("class "), expr, fr, loc)
            got = field_items(expr, bare, fr, loc)
            if got is None:
                return None
            value = graph._container_value(*got)
            return graph._materialize((fr, "return", len(log.events)), value, {"lane": 0, "fr": fr, "loc": loc})

        def returns_a_value(line: int) -> bool:
            """Whether the function starting at ``line`` has a ``return`` with a value."""
            depth, opened = 0, False
            # A lambda's frame starts at its first statement, not at its header.
            for text in src_lines[body_start(src_lines, max(line, 1)) - 1:]:
                code = text.split("//", 1)[0]
                if re.search(r"\breturn\b\s*[^;\s]", code):
                    return True
                depth += code.count("{") - code.count("}")
                opened = opened or "{" in code
                if opened and depth <= 0:
                    break
            return False

        def closes_function(func: str, line: int) -> bool:
            """Whether ``line`` is the closing brace of ``func``, which every return passes."""
            start = function_start(src_lines, func, line)
            depth, opened = 0, False
            for number in range(start, len(src_lines) + 1):
                code = src_lines[number - 1].split("//", 1)[0]
                depth += code.count("{") - code.count("}")
                opened = opened or "{" in code
                if opened and depth <= 0:
                    return number == line and returns_a_value(start)
            return False

        def user_stack(frames: list[dict[str, Any]]) -> list[dict[str, Any]]:
            return [f for f in frames if is_user_frame(f, user_files)]

        def frame_stem(fr: dict[str, Any]) -> str:
            func = str(fr.get("func") or "")
            if "<lambda" in func or func.startswith("operator()"):
                # GDB names a lambda after its enclosing function.
                try:
                    return lambda_name(callables, int(fr.get("line") or 0))
                except ValueError:
                    return "lambda"
            return _fn_stem(func)

        def stack_keys(users: list[dict[str, Any]]) -> list[str]:
            # Depth from the root, not the program counter. The counter changes
            # on every step of one frame; the depth stays put until that frame
            # returns, including when the same function calls itself.
            n = len(users)
            return [f"{frame_stem(fr)}#{n - 1 - i}" for i, fr in enumerate(users)]

        def user_site() -> dict[str, Any]:
            """``loc`` of the innermost user line, for stops inside the runtime."""
            for fr in list_frames():
                if is_user_frame(fr, user_files) and "l" in (here := loc_of(fr)):
                    return {"loc": here}
            return {}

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

        def list_vars(focus: str = "", extra: set[str] | None = None) -> list[dict[str, Any]]:
            # simple-values leaves containers as {...}. Expanding every one on
            # every line is what makes a graph trace take minutes, so only a
            # container named on this source line is printed, and only up to
            # the element cap set above.
            known = sess.ready.pop(listing, None)
            r = [known] if known else sess.cmd(listing)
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
                            if item.get("value") is not None:
                                item["value"] = deref_value(str(item["value"]), str(item.get("type") or ""))
                            raw = str(item.get("value") or "").strip()
                            name = str(item.get("name") or "")
                            parsed = parse_gdb_value(raw) if raw else None
                            omitted = raw in {"", "{...}", "..."} or raw.startswith(("{", "@")) or raw.endswith("]") or "{...}" in raw
                            named = bool(name) and (
                                lang == "rust" or
                                (bool(focus) and re.search(rf"\b{re.escape(name)}\b", focus) is not None)
                                or name in (extra or set())
                            )
                            if omitted and named and not isinstance(parsed, (int, float, list)):
                                shown = evaluate(name)
                                if shown and shown.startswith("@") and " " not in shown.strip():
                                    # A libstdc++ string reference prints as an address. Read the
                                    # pointer and the length already stored in the object.
                                    ptr = evaluate(f"{name}._M_dataplus._M_p")
                                    length = evaluate(f"{name}._M_string_length")
                                    quoted = re.search(r'"((?:\\.|[^"\\])*)"', ptr or "")
                                    if quoted and length and re.fullmatch(r"\d+", length.strip()):
                                        data = literal_bytes(quoted.group(1))
                                        n = int(length.strip())  # in bytes
                                        if data is not None and len(data) >= n:
                                            shown = _as_literal(utf8_text(data[:n]))
                                if shown and (str(item.get("type") or "").endswith("&") or "(&)" in str(item.get("type") or "")):
                                    shown = deref_value(shown, str(item.get("type") or ""))
                                    if shown.startswith("@"):
                                        shown = "{...}"  # a container: read through its fields
                                if shown:
                                    item["value"] = shown
                        return out
            return []

        def list_frames(command: str = "-stack-list-frames") -> list[dict[str, Any]]:
            known = sess.ready.get(command)
            r = [known] if known else sess.cmd(command)
            for rec in r:
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    return _unwrap_frames((rec.get("results") or {}).get("stack"))
            return []

        recovery_points: list[str] = []

        def resume_to_user_line() -> list[dict[str, Any]]:
            """Leave library code the debugger cannot unwind: run to the next user line.

            ``-exec-finish`` fails in a statically linked library with no frame
            information. Continuing blindly would drop the rest of the program
            from the recording.
            """
            if not recovery_points:
                lines_to_mark = []
                for number, text in enumerate(src_lines, 1):
                    code_text = text.strip()
                    if not code_text or code_text.startswith(("//", "/*", "*", "#", "}")):
                        continue
                    lines_to_mark.append(f"-break-insert {_mi_quote(f'{source.name}:{number}')}")
                for answered_lines in sess.cmd_many(lines_to_mark):  # one write, not one per line
                    for rec in answered_lines:
                        bkpt = (rec.get("results") or {}).get("bkpt")
                        if isinstance(bkpt, dict) and bkpt.get("number"):
                            recovery_points.append(str(bkpt["number"]))
            else:
                sess.cmd("-break-enable " + " ".join(recovery_points))
            recs = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
            if recovery_points:
                sess.cmd("-break-disable " + " ".join(recovery_points))
            return recs

        def go(command: str) -> list[dict[str, Any]]:
            """Resume, asking in the same write what the stop expected next asked last time."""
            # A query sent for a place the program does not reach is wasted work, and a
            # failed one is dear; so only that place's own are sent. The first time on
            # from here, what this stop asked is the best guess.
            expected = history.get(follows[place_now[0]], {}) if place_now[0] in follows else asked
            frames_query = _TOP_FRAMES if len(cached_frames) > _DEEP_STACK else "-stack-list-frames"
            settled = memo.before_moving(sess)
            next_function = follows[place_now[0]][0] if place_now[0] in follows else scope[0]
            wanted, reads = memo.split(next_function, list(expected))
            queries = ["-stack-info-depth", frames_query, listing, *wanted[:400], *reads]
            records = sess.resume(command, list(dict.fromkeys(queries)), timeout=run_timeout, ahead=settled)
            memo.moved(sess.ahead_answers, settled)
            return records

        def stack_depth() -> str | None:
            known = sess.ready.get("-stack-info-depth")
            for rec in [known] if known else sess.cmd("-stack-info-depth"):
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    return (rec.get("results") or {}).get("depth")
            return None

        def command_for(expr: str) -> str:
            return f"-data-evaluate-expression {_mi_quote(expr)}"

        def evaluate(expr: str) -> str | None:
            # A layout probe that the static type rules out fails every time it
            # is repeated in that function, and a failure costs far more than a
            # value (about 15 ms on Windows).
            if (scope[0], expr) in ill_typed or stores_into_program(expr):
                return None
            queries[0] += 1
            return ask(expr)

        def ask(expr: str, again: bool = True) -> str | None:
            """The answer at this stop, not counted against a loop's query budget. With
            ``again``, the next stop at this place asks it along with its step."""
            probe = (scope[0], expr)
            if probe in ill_typed or stores_into_program(expr):
                return None
            command = command_for(expr)
            known = sess.ready.get(command)
            if again and not (known and known.get("direct")):
                asked.setdefault(command, None)
            r = [known] if known else sess.cmd(command)
            for rec in r:
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    val = (rec.get("results") or {}).get("value")
                    if val is None:
                        return None
                    if again and not (known and (known.get("memo") or known.get("direct"))):
                        memo.note((scope[0], command), expr, rec, sess.moves)
                    return fold_strings(str(val)) if "_M_dataplus" in str(val) else str(val)
                if rec.get("kind") == "^" and _ILL_TYPED.search(str((rec.get("results") or {}).get("msg") or "")):
                    ill_typed.add(probe)
            return None

        def ahead(exprs: list[str]) -> None:
            """Ask for values about to be read, all in one write (see GdbSession.prefetch)."""
            sess.prefetch([command_for(e) for e in exprs
                           if (scope[0], e) not in ill_typed and not stores_into_program(e)])

        evaluate.ahead = ahead  # type: ignore[attr-defined]  # readers that know their next reads use it

        def answer(expr: str, value: str) -> None:
            sess.ready[command_for(expr)] = {
                "kind": "^", "cls": "done", "results": {"value": value}, "direct": True}

        vectors = VectorReads(ask, lambda expr: ask(expr, again=False), ahead,
                              lambda expr: _type_text(expr).removeprefix("type = ").strip(),
                              lambda expr: "direct" in (sess.ready.get(command_for(expr)) or {}), answer, MAX_ITEMS)
        evaluate.direct = vectors.read  # type: ignore[attr-defined]  # asked before a vector is read

        def visible(name: str) -> bool:
            """Whether the debugger sees ``name`` now. Asked afresh: at an inlined
            call GDB can switch frames part-way through reading a stop."""
            answer = sess.cmd(f"-data-evaluate-expression {_mi_quote(name)}")
            return any(r.get("kind") == "^" and r.get("cls") == "done" for r in answer)

        type_cache: dict[tuple[str, str], str] = {}
        unknown_here: set[tuple[str, str, str]] = set()
        declared_as: dict[tuple[str, str], str] = {}  # (function, name) -> the type listed now

        def note_declarations(variables: list[dict[str, Any]]) -> None:
            """Two loops may each declare an ``e``: what was learnt of one is not the other."""
            listed: dict[str, str] = {}
            for item in variables:
                listed.setdefault(str(item.get("name") or ""), str(item.get("type") or ""))
            for name, declared in listed.items():
                if declared_as.setdefault((scope[0], name), declared) != declared:
                    declared_as[scope[0], name] = declared
                    type_cache.pop((scope[0], name), None)
                    # ... nor is what was learnt of its members.
                    for stale in [k for k in type_cache if k[0] == scope[0] and not k[1].isidentifier()]:
                        del type_cache[stale]
                    ill_typed.difference_update({probe for probe in ill_typed if probe[0] == scope[0]})

        focus_line = [""]
        pending_line: list[dict[str, int] | None] = [None]

        def _type_text(name: str) -> str:
            # A name means different things in different functions. "No symbol"
            # holds only for the line that asked: it may come into scope later.
            known = type_cache.get((scope[0], name))
            if known is not None:
                return known
            missing = (scope[0], name, focus_line[0])
            if missing in unknown_here:
                return ""
            text = ""
            for rec in sess.cli(f"whatis {name}"):
                if rec.get("kind") == "~":
                    text += str(rec.get("text") or "")
            if text:
                type_cache[scope[0], name] = text
            else:
                unknown_here.add(missing)
            return text

        def _storage_kind(name: str, storage: str) -> str:
            if storage != "adapter":
                return storage
            text = _type_text(name)
            if "priority_queue" in text:
                return "priority_queue"
            if "stack" in text and "queue" not in text:
                return "stack"
            if "queue" in text:
                return "queue"
            return "vector"

        def note_cut(name: str) -> None:
            """Mark the recording if a cut value is real and not uninitialised memory."""
            kind = _type_text(name)
            if any(int(size) > MAX_ITEMS for size in re.findall(r"\[(\d+)\]", kind)):
                _clip(MAX_ITEMS + 1)  # the declared size is over the cap
            elif "string" in kind:
                length = _eval_int(evaluate, f"{name}._M_string_length")
                room = _eval_int(evaluate, f"{name}._M_allocated_capacity")
                if length and room and length <= room < 1 << 28:
                    _clip(length)

        def publish(fr_id: int, loc: dict[str, int], key: str, items: list[Any], storage: str,
                    bound: str | None = None) -> int:
            nonlocal next_oid
            encoded: list[Any] = []
            if key in objects:
                base = objects[key].get("key", key)
                for i, before in enumerate(objects[key].get("items") or []):
                    if isinstance(before, list) and (i >= len(items) or not isinstance(items[i], list)):
                        row = f"{base}[{i}]"
                        for gone in [k for k in objects if k == row or k.startswith(row + "[")]:
                            del objects[gone]
            for i, item in enumerate(items[:_clip(len(items))]):
                if isinstance(item, list):
                    base = objects.get(key, {}).get("key", key)
                    encoded.append({"t": "ref", "oid": publish(fr_id, loc, f"{base}[{i}]", item, "vector")})
                else:
                    encoded.append(enc_value(item))
            snap = {"kind": "list", "items": encoded, "len": len(items), **({"trunc": True} if len(items) > MAX_ITEMS else {})}
            if storage == "tuple":
                snap["kind"] = "tuple"
            type_name = {
                "priority_queue": "priority_queue", "queue": "queue", "stack": "stack",
                "vector": "vector", "deque": "deque", "list": "list", "multiset": "multiset", "tuple": "tuple",
                "optional": "optional", "bitset": "bitset",
            }.get(storage, "array")
            if key not in objects:
                oid = next_oid
                next_oid += 1
                objects[key] = {"oid": oid, "items": items, "key": key}
                log.add("obj.new", "reconstructed", {
                    "lane": 0, "fr": fr_id, "loc": loc, "oid": oid, "gen": 1,
                    "type": {"name": type_name, "kind": snap["kind"]}, "snap": snap,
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

        def _publish_set(fr: int, bound: str, members: list[Any], here: dict[str, int], scope: str = "local",
                         key: str = "") -> None:
            nonlocal next_oid
            encoded = [enc_value(item) for item in members[:_clip(len(members))]]
            snap = {"kind": "set", "items": encoded, "len": len(members), "unordered": True}
            key = key or (f"g:{bound}" if scope == "global" else f"{fr}:{bound}")
            current = {json.dumps(enc_value(item), sort_keys=True): item for item in members}
            if key not in objects:
                oid = next_oid
                next_oid += 1
                objects[key] = {"oid": oid, "members": current}
                log.add("obj.new", "reconstructed", {
                    "lane": 0, "fr": fr, "loc": here, "oid": oid, "gen": 1,
                    "type": {"name": "set", "kind": "set"}, "snap": snap,
                })
                log.add("var.set", "observed", {
                    "lane": 0, "fr": fr, "loc": here, "scope": scope,
                    "name": bound, "v": {"t": "ref", "oid": oid},
                })
                return
            oid = objects[key]["oid"]
            old = objects[key].get("members") or {}
            if old == current:
                return
            for ident, item in current.items():
                if ident not in old:
                    log.add("obj.mut", "reconstructed", {
                        "lane": 0, "fr": fr, "loc": here, "oid": oid,
                        "op": "insert", "v": enc_value(item),
                    })
            for ident, item in old.items():
                if ident not in current:
                    log.add("obj.mut", "reconstructed", {
                        "lane": 0, "fr": fr, "loc": here, "oid": oid,
                        "op": "delete", "old": enc_value(item),
                    })
            objects[key]["members"] = current

        def _publish_rust_map(fr: int, bound: str, entries: list[tuple[Any, Any]], here: dict[str, int], type_name: str = "HashMap",
                              scope: str = "local", key: str = "") -> None:
            nonlocal next_oid
            encoded = [[enc_value(key), enc_value(val)] for key, val in entries[:_clip(len(entries))]]
            snap = {"kind": "dict", "entries": encoded, "len": len(entries)}
            key = key or (f"g:{bound}" if scope == "global" else f"{fr}:{bound}")
            current = {json.dumps(enc_value(k), sort_keys=True): (k, v) for k, v in entries}
            if key not in objects:
                oid = next_oid
                next_oid += 1
                objects[key] = {"oid": oid, "entries": current}
                log.add("obj.new", "reconstructed", {
                    "lane": 0, "fr": fr, "loc": here, "oid": oid, "gen": 1,
                    "type": {"name": type_name, "kind": "dict"}, "snap": snap,
                })
                log.add("var.set", "observed", {
                    "lane": 0, "fr": fr, "loc": here, "scope": scope,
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

        def snapshot_arrays(fr_id: int, variables: list[dict[str, Any]], loc: dict[str, int], executed: str = "",
                            stop_line: int = 0) -> None:
            ints: dict[str, int] = {}
            arrays: list[tuple[str, list[Any], str]] = []
            ptrs: list[tuple[str, str]] = []
            note_declarations(variables)
            for item in variables:
                name = str(item.get("name") or "")
                raw = str(item.get("value") or "")
                if not name or name.startswith("__"):
                    continue
                if (lang in {"c", "cpp"} and str(item.get("arg")) not in {"1", "true"}
                        and not constructed(fr_id, name, stop_line or int(loc.get("l") or 0))):
                    continue
                if lang == "rust":
                    if "hash::map::HashMap" in raw:
                        entries = _rust_hashmap_entries(evaluate, name)
                        if entries is not None:
                            _publish_rust_map(fr_id, name, entries, loc)
                            continue
                    rust_items = parse_rust_list(raw)
                    if rust_items is None and ("alloc::vec::Vec" in raw or "RawVec" in raw):
                        rust_items = _rust_vec_items(sess, evaluate, name, _type_text(name))
                    if rust_items is None and ("data_ptr" in raw or "&mut [" in raw or raw.strip().startswith("&[")):
                        rust_items = _rust_slice_items(sess, evaluate, name, _type_text(name))
                    if rust_items is not None:
                        arrays.append((name, rust_items, "array"))
                        continue
                    if raw.startswith(("alloc::", "std::", "core::")):
                        continue  # a library layout is not the program's data
                if lang in {"c", "cpp"} and _CUT_VALUE.search(raw):
                    note_cut(name)
                if lang in {"c", "cpp"}:
                    element, dims = array_type(str(item.get("type") or ""))
                    kind = book.kind(element) if dims else None
                    if kind and "(&)" in str(item.get("type") or ""):
                        shown = evaluate(f"*&{name}") or ""  # a reference prints as an address
                        raw = shown[shown.find("{"):] if "{" in shown else raw
                    if kind and (kind != "char" or len(dims) > 1):
                        values = (parse_gdb_value(raw) if kind == "char" else array_values(raw, kind, len(dims)))
                        if isinstance(values, list):
                            arrays.append((name, values, "array"))
                        continue
                parsed = parse_gdb_value(raw)
                if isinstance(parsed, int):
                    ints[name] = parsed
                elif isinstance(parsed, list) and all(isinstance(x, (int, float)) for x in parsed):
                    arrays.append((name, parsed, "array"))
                elif lang == "cpp" and graph.nested(_type_text(name)):
                    continue  # read element by element with the objects
                elif lang == "cpp" and (raw.startswith("{") or any(k in raw for k in ("vector", "queue", "list", "unordered")) or raw in {"{...}", "..."}):
                    got = _cxx_container(evaluate, name, _type_text(name))
                    if got:
                        got = typed_items(got[0], _type_text(name), book, lambda t, v: graph.pointer(t, v, fr_id, loc)), got[1]
                        never_read.discard((fr_id, name))
                    elif _STD_CONTAINER.match(_type_text(name)) and visible(name):
                        # Also when an earlier stop read it: what is recorded may be stale.
                        # A name the debugger cannot see from here is read at the next
                        # stop that can see it, not reported as unreadable.
                        never_read.add((fr_id, name))
                        lose_contents(fr_id, name, _type_text(name), fr_id, loc)
                    if got:
                        items, storage = got
                        if storage in {"map", "set"}:
                            arrays.append((name, items, storage))
                        else:
                            arrays.append((name, _plain_items(items), _storage_kind(name, storage)))
                elif isinstance(parsed, str) and _HEX.match(parsed):
                    # ``p@n`` past a pointer to one struct reads unrelated memory.
                    if _SCALAR_POINTER.match(str(item.get("type") or "")):
                        ptrs.append((name, parsed))
            # Pointer + nearby length: *name@count
            for name, _ptr in ptrs:
                count = None
                for cand in ("n", "len", "length", "size", "count", "N"):
                    if cand in ints and ints[cand] > 0:
                        count = _clip(ints[cand])
                        break
                if count is None:
                    continue
                printed = evaluate(f"*{name}@{count}")
                if printed:
                    parsed = parse_gdb_value(printed)
                    if isinstance(parsed, list):
                        arrays.append((name, parsed, "array"))
            declared_types = {str(v.get("name") or ""): str(v.get("type") or "") for v in variables}
            own: list[tuple[str, str]] = []  # (key, name) of what is recorded under this name
            for name, items, storage in arrays:
                key = f"{fr_id}:{name}"
                type_text = declared_types.get(name, "")
                place = None
                if lang == "cpp" and (type_text.endswith("&") or "(&)" in type_text):
                    referred = _ptr_int(address_of(name)) or 0
                    place = places.find(referred, canonical(type_text))
                    if referred:
                        # A reference that moves on names another object, not a changed one.
                        key = f"{fr_id}:{name}@{referred:x}"
                if isinstance(place, tuple):  # a member: its own recorder updates it
                    value = graph.refresh(place, name, canonical(type_text), fr_id, loc)
                    if value is not None:
                        bind_alias(fr_id, name, value, loc)
                        continue
                elif place in objects:
                    key = place
                    bind_alias(fr_id, name, {"t": "ref", "oid": objects[key]["oid"]}, loc)
                else:
                    own.append((key, name))
                if storage == "map":
                    _publish_rust_map(fr_id, name, items, loc, "map", key=key)
                    continue
                if storage == "set":
                    _publish_set(fr_id, name, items, loc, key=key)
                    continue
                known = objects.get(key)
                # The call is the line that just finished. Emitting it before the
                # new snapshot keeps the recorded head as the value the call returned.
                if storage == "priority_queue" and executed and known:
                    fn = None
                    if re.search(rf"\b{re.escape(name)}\s*\.\s*(?:push|emplace)\b", executed):
                        fn = "std.priority_queue.push"
                    elif re.search(rf"\b{re.escape(name)}\s*\.\s*pop\b", executed):
                        fn = "std.priority_queue.pop"
                    if fn:
                        log.add("call.native", "observed", {
                            "lane": 0, "fr": fr_id, "fn": fn, "args": [{"t": "ref", "oid": known["oid"]}],
                        })
                publish(fr_id, loc, key, items, storage, name)
            for key, name in own:
                register_owner(key, name)
                if key in objects:
                    named[fr_id, name] = objects[key]["oid"]
                    named_as[fr_id, name] = _type_text(name).removeprefix("type = ")
            for name, _, _ in arrays:
                shown_again(fr_id, name, fr_id, loc)
            if lang not in {"c", "cpp"}:
                return
            if not globals_listed[0]:
                list_globals()
            for name, type_text, expr in user_globals:
                element, dims = array_type(type_text)
                kind = book.kind(element)
                if not kind and not dims and element.startswith("std::"):
                    got = field_items(expr, f"type = {element}", fr_id, loc)
                    if got is None:
                        never_read.add((0, name))
                        lose_contents(0, name, element, fr_id, loc)
                        continue
                    never_read.discard((0, name))
                    items, storage = got
                    if storage == "map":
                        _publish_rust_map(fr_id, name, items, loc, "map", scope="global")
                    elif storage == "set":
                        _publish_set(fr_id, name, items, loc, scope="global")
                    else:
                        publish(fr_id, loc, f"g:{name}", items, _storage_kind(name, storage), name)
                    register_owner(f"g:{name}", expr)
                    if f"g:{name}" in objects:
                        named[0, name] = objects[f"g:{name}"]["oid"]
                    shown_again(0, name, fr_id, loc)
                    continue
                if not kind:
                    if len(dims) == 1 and dims[0] <= 32 and element.startswith("std::"):
                        rows = [field_items(f"{expr}[{i}]", f"type = {element}", fr_id, loc) for i in range(dims[0])]
                        if all(row is not None for row in rows):
                            publish(fr_id, loc, f"g:{name}", [row[0] for row in rows if row is not None], "array", name)
                    continue
                if len(dims) == 1 and dims[0] > MAX_ITEMS:
                    _clip(dims[0])
                    expr = f"{expr}[0]@{MAX_ITEMS}"
                printed = evaluate(expr)
                if printed is None:
                    continue
                if dims and not (kind == "char" and len(dims) == 1):
                    values = parse_gdb_value(printed) if kind == "char" else array_values(printed, kind, len(dims))
                    if isinstance(values, list):
                        publish(fr_id, loc, f"g:{name}", values, "array", name)
                    continue
                value = parse_gdb_value(printed) if dims else scalar_value(printed, kind)
                if value is None:
                    continue
                encoded = enc_value(value)
                if objects.get(f"global:{name}") != json.dumps(encoded):
                    objects[f"global:{name}"] = json.dumps(encoded)
                    log.add("var.set", "observed", {
                        "lane": 0, "fr": fr_id, "loc": loc, "scope": "global", "name": name, "v": encoded,
                    })

        def list_globals() -> None:
            """The program's own file-scope variables; -stack-list-variables omits them."""
            globals_listed[0] = True
            for rec in sess.cmd("-symbol-info-variables", timeout=20.0):
                if rec.get("kind") != "^" or rec.get("cls") != "done":
                    continue
                for unit in ((rec.get("results") or {}).get("symbols") or {}).get("debug") or []:
                    path = str(unit.get("fullname") or unit.get("filename") or "")
                    if _norm_path(path) not in user_files:
                        continue
                    for symbol in unit.get("symbols") or []:
                        # GDB tags some libstdc++ symbols ``adj[abi:cxx11]``; left in,
                        # the tag parses as a subscript and reads ``adj[0]`` as ``adj``.
                        name = re.sub(r"\[abi:\w+\]", "", str(symbol.get("name") or ""))
                        if not name or name.startswith("__"):
                            continue
                        expr = name if "::" in name else f"'{Path(path).name}'::{name}"
                        type_text = str(symbol.get("type") or "")
                        if lang == "cpp" and re.fullmatch(r"[A-Za-z_][\w:]*", type_text) and not book.kind(type_text):
                            resolved = type_of(type_text)  # ``using Grid = std::vector<...>``
                            if resolved.startswith("std::"):
                                type_text = resolved
                        user_globals.append((name, type_text, expr))

        def address_of(name: str) -> str | None:
            found = re.search(r"0x[0-9a-fA-F]+", evaluate(f"&{name}") or "")
            return found.group(0) if found else None

        def canonical(type_text: str) -> str:
            """One spelling of a type, however a variable, member or pointer declares it."""
            text = re.sub(r"\bconst\b", " ", type_text.removeprefix("type = ")).replace("(&)", "")
            text = text.strip().rstrip("&").strip()
            if re.fullmatch(r"[A-Za-z_][\w:]*", text) and not text.startswith("std::"):
                if text not in aliases_of:
                    aliases_of[text] = type_of(text)
                text = aliases_of[text] or text
            return re.sub(r"\s|__cxx11::", "", text)

        def register_place(key: Any, expr: str) -> None:
            """Remember where the container ``expr`` lives, and the rows inside it."""
            if key not in addressed:
                address = _ptr_int(address_of(expr))
                if not address:
                    return
                addressed[key] = canonical(type_of(expr))
                places.add(address, addressed[key], key)
            element, dims = array_type(addressed[key])
            if len(dims) > 1:
                # Rows of a C array of arrays are reached by address, as the rows of a vector of vectors are.
                address = _ptr_int(address_of(expr))
                stride = _eval_int(evaluate, f"sizeof(({expr})[0])")
                places.rows(key, address or 0, stride or 0, dims[0], element + "".join(f"[{n}]" for n in dims[1:]))
            head, args = template_parts(addressed[key])
            if head == "vector" and args and args[0].startswith("std::"):
                vectors.read(expr)
                start = f"({expr})._M_impl._M_start"
                count = _eval_int(evaluate, f"({expr})._M_impl._M_finish-{start}")
                stride = _eval_int(evaluate, f"sizeof(*{start})") if count else None
                first = _ptr_int(evaluate(start)) if count else None
                places.rows(key, first or 0, stride or 0, count or 0, canonical(args[0]))

        def register_owner(key: str, name: str) -> None:
            if lang == "cpp" and key in objects:
                register_place(key, name)

        def lose_contents(owner: int, name: str, type_text: str, fr: int, loc: dict[str, int]) -> None:
            """A container recorded earlier cannot be read: its old contents are not its value.

            Every name that shows it is rebound to an opaque value, so nothing
            draws the stale elements, and the gap is placed where it happened.
            """
            oid = named.get((owner, name)) or bound_aliases.get((owner, name))
            if oid is None or (owner, name) in lost:
                return  # never read: reported when the recording ends
            type_text = type_text.removeprefix("type = ")
            if named_as.get((owner, name), type_text) != type_text:
                return  # another declaration reusing the name, not the container read before
            if owner and declaring(name, int(loc.get("l") or 0)):
                return  # on its declaration line the name does not hold its value yet
            live = {0, *frames_open.values()}
            holders = [k for k, seen in {**named, **bound_aliases}.items() if seen == oid and k[0] in live]
            for held, bound in holders:
                lost[held, bound] = oid
                log.add("var.set", "observed", {
                    "lane": 0, "fr": held or fr, "loc": loc, "scope": "local" if held else "global",
                    "name": bound, "v": {"t": "opaque", "type": type_text.split("<")[0]},
                })
            log.add("gap", "observed", {
                "lane": 0, "fr": fr, "loc": loc, "reason": "unsupported", "scope": "values",
                "detail": f"the contents of {name} could not be read on line {loc.get('l')}; "
                          "it is shown as unknown until it can be read again",
            })

        def shown_again(owner: int, name: str, fr: int, loc: dict[str, int]) -> None:
            oid = lost.pop((owner, name), None)
            if oid is not None:
                log.add("var.set", "observed", {
                    "lane": 0, "fr": fr, "loc": loc, "scope": "local" if owner else "global",
                    "name": name, "v": {"t": "ref", "oid": oid},
                })

        def bind_alias(fr_id: int, name: str, value: dict[str, Any], loc: dict[str, int]) -> None:
            named_as[fr_id, name] = _type_text(name).removeprefix("type = ")
            if bound_aliases.get((fr_id, name)) != value["oid"]:
                bound_aliases[fr_id, name] = value["oid"]
                log.add("var.set", "observed", {
                    "lane": 0, "fr": fr_id, "loc": loc, "scope": "local", "name": name, "v": value,
                })

        def shared_container(address: int, type_text: str, lvalue: str, fr: int,
                             loc: dict[str, int]) -> dict[str, Any] | None:
            """The recorded container at ``address``, brought up to date through ``lvalue``."""
            type_text = canonical(type_text)
            place = places.find(address, type_text)
            if isinstance(place, tuple):
                return graph.refresh(place, lvalue, type_text, fr, loc)
            if place not in objects:
                return None
            got = field_items(lvalue, type_text, fr, loc)
            if got is not None:
                items, storage = got
                if storage == "map":
                    _publish_rust_map(fr, "", items, loc, "map", key=place)
                elif storage == "set":
                    _publish_set(fr, "", items, loc, key=place)
                elif "items" in objects[place]:
                    held = storage if storage != "adapter" else next(
                        (k for k in ("priority_queue", "stack", "deque", "queue") if f"std::{k}<" in type_text), "vector")
                    publish(fr, loc, place, items, held)
                register_place(place, lvalue)
            return {"t": "ref", "oid": objects[place]["oid"]}

        def forget_places(oid: int) -> None:
            """The containers that were members of a dead object are gone with it."""
            places.forget(lambda k: isinstance(k, tuple) and k[:2] == ("obj", oid))
            for key in [k for k in addressed if isinstance(k, tuple) and k[:2] == ("obj", oid)]:
                del addressed[key]

        # (fr, line, expression, size, what the expression held before a line that may skip its
        # ``new``, constructors seen before the line ran)
        blocks_due: list[tuple[int, int, str, int, int | None, int]] = []
        untracked_alloc = [False]
        pending_alloc: list[str | None] = [None]

        def alloc_gap(why: str) -> None:
            """A block whose lifetime cannot be followed is said so once, not dropped quietly."""
            if untracked_alloc[0]:
                return
            untracked_alloc[0] = True
            log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "objects",
                "detail": f"{why}; objects stored there are not followed through their lifetime, "
                          "so values read from them later may belong to another object",
            })

        def stored_in_container(target: str) -> tuple[int | None, bool]:
            """(address, hazard) for a target ``base[key]`` that the debugger would not read.

            ``base[key]`` on a class is ``operator[]``, which the debugger will not run. For a
            ``std::map``, ``std::unordered_map`` or ``std::vector`` the container's own storage
            is read instead (the entry whose key equals the key's value, or the element at the
            index): no code of the program runs. ``hazard`` says the address is unknown because
            the base is a class whose indexing only running code could answer; a plain array or
            pointer that cannot be read (out of scope at that stop) is not that.
            """
            hit = re.fullmatch(r"(.+?)\s*\[\s*([^\[\]]+?)\s*\]", target.strip())
            if not hit or not reads_only(hit[1]) or not reads_only(hit[2]):
                return None, False
            base, key_text = hit[1], hit[2]
            container_type = type_of(base)
            if not container_type:
                return None, False
            if container_type.rstrip().endswith(("]", "*")):
                return None, False  # an array or pointer: no code runs to index it
            is_map = "map<" in container_type
            is_vector = bool(re.search(r"std::(?:__cxx11::)?vector<", container_type)) and "vector<bool" not in container_type
            if not (is_map or is_vector):
                return None, True  # any other class indexes through code the debugger will not run
            shown_key = evaluate(key_text)
            if shown_key is None:
                return None, False  # the key is out of scope at this stop: unreadable, not a hazard
            if is_vector:
                # The key is read at a later stop than the store ran at (a one-line loop has moved it on):
                # an index outside the vector is not an element, so nothing is read from it.
                index, size = _eval_int(evaluate, key_text), _eval_int(evaluate, f"({base})._M_impl._M_finish - ({base})._M_impl._M_start")
                if index is None or size is None or not 0 <= index < size:
                    return None, True
                return _ptr_int(evaluate(f"({base})._M_impl._M_start[{key_text}]")), True
            wanted = parse_gdb_value(shown_key)
            reader = _cxx_hash if "unordered_" in container_type else _cxx_assoc
            read = reader(evaluate, base, container_type) if wanted is not None else None
            matches = [cell for cell in (read[1] if read else []) if isinstance(cell, tuple) and len(cell) == 2 and cell[0] == wanted]
            if len(matches) != 1:
                return None, True
            value = matches[0][1]
            return (value if isinstance(value, int) and value > 0 else _ptr_int(str(value))), True

        def held_at(target: str) -> int | None:
            """The pointer ``target`` holds now; None when that cannot be read without running code."""
            if not reads_only(target):
                return None
            read = evaluate(target)
            return _ptr_int(read) if read is not None else stored_in_container(target)[0]

        def note_blocks(fr: int, line: int) -> None:
            """Blocks allocated by statements this frame has now run."""
            for entry in [e for e in blocks_due if e[0] == fr and e[1] != line]:
                blocks_due.remove(entry)
                # A line that may skip its ``new`` leaves a live object where the pointer is. A pointer that
                # was null before the line did get a new block, even at the address of an object the
                # debugger did not see released.
                may_skip = bool(_CONDITIONAL.search(_code(src_lines[entry[1] - 1]))) if 1 <= entry[1] <= len(src_lines) else False
                may_skip = may_skip and entry[4] != 0
                if not reads_only(entry[2]):
                    alloc_gap("an allocation stored through an expression that could run code "
                              "(for example map[key] = new T) was not read back")
                    continue
                read = evaluate(entry[2])
                if read is None:
                    stored, hazard = stored_in_container(entry[2])
                    if stored:
                        if not (may_skip and graph.alive(stored)):
                            graph.block(stored, entry[3], since=entry[5])
                    elif hazard:
                        alloc_gap("an allocation stored through an expression the debugger would not read "
                                  "without running code (for example a user operator[])")
                    continue
                address = _ptr_int(read)
                if address and not (may_skip and graph.alive(address)):
                    graph.block(address, entry[3], since=entry[5])

        def forget_range(low: int, high: int) -> None:
            for key in places.forget_range(low, high):
                addressed.pop(key, None)

        def variables_at(level: Any) -> list[dict[str, Any]]:
            command = f"-stack-list-variables --thread 1 --frame {int(level or 0)} --simple-values"
            asked[command] = command  # so the next step in this function brings it along
            r = [sess.ready[command]] if command in sess.ready else sess.cmd(command)
            for rec in r:
                if rec.get("kind") == "^" and rec.get("cls") == "done":
                    found = (rec.get("results") or {}).get("variables") or []
                    return [v for v in found if isinstance(v, dict) and v.get("name")]
            return []

        def entry_args(fr: dict[str, Any], fr_id: int, aliases: list[tuple[str, int]]) -> list[dict[str, Any]]:
            args = []
            for item in variables_at(fr.get("level")):
                if str(item.get("arg")) not in {"1", "true"}:
                    continue
                name = str(item["name"])
                raw = str(item.get("value") or "").strip()
                type_text = str(item.get("type") or "")
                raw = deref_value(raw, type_text)
                if lang == "cpp" and type_text.endswith("&") and int(fr.get("level") or 0) == 0:
                    address = _ptr_int(address_of(name))
                    owner = places.find(address, canonical(type_text)) if address else None
                    oid = None
                    if isinstance(owner, str) and owner in objects:
                        objects[f"{fr_id}:{name}"] = objects[owner]
                        oid = objects[owner]["oid"]
                    elif isinstance(owner, tuple):
                        value = graph.refresh(owner, name, canonical(type_text), fr_id, loc_of(fr))
                        oid = value["oid"] if value else None
                    if oid is not None:
                        aliases.append((name, oid))
                        bound_aliases[fr_id, name] = oid
                        args.append({"name": name, "v": {"t": "ref", "oid": oid}})
                        continue
                if lang == "cpp" and _STRING_TYPE.match(type_text) and reads_only(name):
                    # A string passed by reference or by value: its text is its value.
                    text = string_text(evaluate(f"*&({name})") or "")
                    if text is not None:
                        args.append({"name": name, "v": enc_value(text)})
                        continue
                if not raw:
                    # A container or struct parameter; its contents are
                    # recorded by the snapshots inside the function.
                    args.append({"name": name, "v": {"t": "opaque", "type": str(item.get("type") or "object")}})
                    continue
                kind = typed_kind(type_text, raw)
                parsed = scalar_value(raw, kind) if kind else parse_gdb_value(raw)
                if kind and parsed is None:
                    args.append({"name": name, "v": {"t": "opaque", "type": type_text}})
                    continue
                if isinstance(parsed, int) and not kind:
                    objects[f"var:{fr_id}:{name}"] = parsed
                args.append({"name": name, "v": enc_value(parsed)})
            return args

        def refresh_caller(caller: dict[str, Any], fr_id: int, callee: str) -> None:
            """A call in the middle of a line (a one-line loop): record the caller's
            integers that the call passes, which are therefore initialised."""
            text = source_line(caller)
            call = re.search(rf"\b{re.escape(callee)}\s*\(", text)
            if not call:
                return
            # Only what stands inside the call's parentheses: the rest of the line has not run.
            end, depth = call.end(), 1
            while end < len(text) and depth:
                depth += {"(": 1, ")": -1}.get(text[end], 0)
                end += 1
            passed = line_idents(re.sub(r"&\s*\w+", " ", text[call.end():end - (not depth)]))
            if not passed:
                return
            hidden = inner_loop_names.get(int(loc_of(caller).get("l") or 0), set())
            for item in variables_at(caller.get("level")):
                name = str(item["name"])
                value = parse_gdb_value(deref_value(str(item.get("value") or "").strip(), str(item.get("type") or "")))
                if name not in passed or name in hidden:
                    continue
                if lang in {"c", "cpp"} and book.kind(str(item.get("type") or "")) not in (None, "int"):
                    written.setdefault(fr_id, set()).add(name)  # the callee's stop records it
                    continue
                if not isinstance(value, int):
                    continue
                written.setdefault(fr_id, set()).add(name)
                key = f"var:{fr_id}:{name}"
                if objects.get(key) != value:
                    objects[key] = value
                    log.add("var.set", "observed", {
                        "lane": 0, "fr": fr_id, "loc": loc_of(caller), "scope": "local",
                        "name": name, "v": enc_value(value),
                    })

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
            for depth, name in zip(reversed(range(len(prev_root))), exiting):
                fr_id = frames_open.pop(name, None)
                if fr_id is None:
                    continue
                # The stack below the caller was this frame's: nothing in it outlives it.
                low = stack_top.pop(fr_id, None)
                high = stack_top.get(frames_open.get(prev_root[depth - 1], -1)) if depth else None
                if low and high and low < high:
                    graph.retire_range(low, high)
                    forget_range(low, high)
                graph.retire(fr_id)
                alive = graph.live_keys()
                gone = [k for k in addressed if (k.startswith(f"{fr_id}:") if isinstance(k, str) else k not in alive)]
                for key in gone:
                    del addressed[key]
                places.forget(lambda k: k in gone or (isinstance(k, str) and k.startswith(f"{fr_id}:")))
                ret = pending_return.pop(name, None)
                payload: dict[str, Any] = {"lane": 0, "fr": fr_id, "how": "unwind" if unwinding[0] else "return"}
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
                if lang in {"c", "cpp"} and len(entering) == 1 and len(users) > 1 and fr:
                    caller_id = frames_open.get(keys[1])
                    if caller_id is not None:
                        refresh_caller(users[1], caller_id, frame_stem(fr))
                frames_open[name] = fr_id
                if lang in {"c", "cpp"} and len(entering) == 1:
                    # Read at this stop, so the frame is the one just entered.
                    found = _ptr_int(evaluate("$sp"))
                    if found:
                        stack_top[fr_id] = found
                args = []
                aliases: list[tuple[str, int]] = []
                raw_args = fr.get("args") if isinstance(fr, dict) else None
                if isinstance(raw_args, list):
                    for a in raw_args:
                        if isinstance(a, dict) and a.get("name"):
                            args.append({"name": a["name"], "v": enc_value(parse_gdb_value(str(a.get("value") or "")))})
                elif lang in {"c", "cpp"} and fr:
                    args = entry_args(fr, fr_id, aliases)
                shown = frame_stem(fr) or name.split("#", 1)[0]
                log.add("frame.enter", "observed", {
                    "lane": 0,
                    "fr": fr_id,
                    "fn": {"name": shown, "qualname": shown, "fid": 1, "line": int(fr.get("line") or 0) or 1},
                    "args": args,
                    "loc": loc_of(fr),
                })
                for alias, oid in aliases:
                    log.add("var.set", "observed", {
                        "lane": 0, "fr": fr_id, "loc": loc_of(fr), "scope": "local",
                        "name": alias, "v": {"t": "ref", "oid": oid},
                    })
            last_user_stack[:] = keys
            return users

        def new_object_id() -> int:
            nonlocal next_oid
            next_oid += 1
            return next_oid - 1

        if lang == "cpp":
            log.new_oid = new_object_id

        def members_text(type_name: str) -> str:
            return "".join(str(r.get("text") or "") for r in sess.cli(f"ptype/m {type_name}") if r.get("kind") == "~")

        def field_items(expr: str, type_text: str, fr: int, loc: dict[str, int]) -> tuple[list[Any], str] | None:
            got = _cxx_container(evaluate, expr, type_text)
            if got is None:
                return None
            items = typed_items(got[0], type_text, book, lambda t, v: graph.pointer(t, v, fr, loc))
            return (items if got[1] in {"map", "set"} else _plain_items(items)), got[1]

        def string_text(printed: str) -> str | dict[str, Any] | None:
            """A std::string, whether or not ``evaluate`` already folded its dump to text."""
            if printed.startswith('"') and printed.endswith('"'):
                text = parse_gdb_value(printed)
                return text if isinstance(text, (str, dict)) else None
            return libstd_string(printed)

        book = TypeBook(members_text)
        graph = ObjectGraph(log, evaluate, members_text, field_items, enc_value, new_object_id, book, string_text,
                            register_place, shared_container, forget_places, forget_range)
        graph.declaring = declaring
        # C/C++: every local that should be in the recording, by (frame, name).
        # Whatever is still unbound at the end is reported as missing.
        locals_seen: dict[tuple[int, str], str] = {}

        def typed_kind(type_text: str, raw: str) -> str | None:
            """The kind of a scalar the plain integer path cannot record, else None."""
            if lang not in {"c", "cpp"}:
                return None
            kind = book.kind(type_text)
            return None if kind == "int" and _INT.match(raw) else kind

        loop_stops: dict[str, tuple[int, int]] = {}  # breakpoint number -> (the loop's line, jump target)
        loop_turns: dict[int, int] = {}
        loop_queries: dict[int, int] = {}  # line -> debugger queries spent at its turns
        loop_exits: dict[int, int] = {}  # line -> where its code ends
        # Line of a one-line loop -> what its body declares, which no turn stop can read.
        inner_loop_names: dict[int, set[str]] = {
            number: names for number, text in enumerate(src_lines, 1) if (names := inner_names(text))
        } if lang in {"c", "cpp"} else {}
        inner_reported: set[int] = set()
        # A range-for on one line binds its variable inside the body, so it is read at the
        # jump back, before the jump is decided: after the last test it is out of scope.
        range_hits: dict[tuple[int, int], int] = {}  # (frame, line) -> jump-back stops since the loop was entered
        range_gapped: set[int] = set()
        range_by_value: dict[int, bool] = {}  # line -> its reference loop variable names a number (read like a copy)
        # The variables of range-for loops on one line that name elements: before the body binds them
        # they read memory that is not the element, so none is read on the loop's line.
        element_vars: dict[int, set[str]] = {
            number: set(_RANGE_FOR.findall(_code(src_lines[number - 1])))
            for number in loop_lines(src_lines) if _REFERENCE_RANGE.search(_code(src_lines[number - 1]))
        } if lang in {"c", "cpp"} else {}
        range_stepi = [False]  # this stop is one, and the next step moves past the jump
        capped: set[int] = set()  # lines whose turns are no longer recorded
        queries = [0]  # asked of the debugger about values, so far

        def watch_one_line_loops() -> None:
            """Stop at every backward jump that stays on its line: a line step
            alone records such a loop as if it ran once."""
            candidates = loop_lines(src_lines)
            if not candidates:
                return
            table: list[tuple[int, int]] = []
            for rec in sess.cmd(f"-symbol-list-lines {_mi_quote(source.name)}", timeout=20.0):
                for row in (rec.get("results") or {}).get("lines") or []:
                    table.append((int(row["pc"], 16), int(row["line"])))
            ranges = line_ranges(table)
            asked_for = [(line, start, end) for line in candidates for start, end in ranges.get(line, [])]
            answered = sess.cmd_many(
                [f"-data-disassemble -s {start:#x} -e {end:#x} -- 0" for _, start, end in asked_for], timeout=20.0)
            code: dict[int, list[tuple[int, str]]] = {}
            read = bool(table)
            for (line, _, _), records in zip(asked_for, answered):
                found = next((r["results"].get("asm_insns") for r in records
                              if r.get("kind") == "^" and r.get("cls") == "done"), None)
                read = read and found is not None
                code.setdefault(line, []).extend((int(i["address"], 16), str(i["inst"])) for i in found or [])
            jumps = [(line, at, to) for line, held in code.items() for at, to in backward_jumps(held, ranges[line])]
            for line, at, _ in sorted(jumps, key=lambda jump: jump[1]):
                # The end of the line's code, not the instruction after the jump:
                # ``break`` lands beyond that one.
                loop_exits[line] = next(end for start, end in ranges[line] if start <= at < end)
            inserted = sess.cmd_many([f"-break-insert *{at:#x}" for _, at, _ in jumps])
            for (line, _, target), records in zip(jumps, inserted):
                numbers = [str(b["number"]) for r in records
                           if isinstance(b := (r.get("results") or {}).get("bkpt"), dict) and b.get("number")]
                read = read and bool(numbers)
                loop_stops.update((number, (line, target)) for number in numbers)
            if not read:
                log.add("gap", "observed", {
                    # Not unsupported/events: that pair is C's note and leaves a trace complete.
                    "lane": 0, "reason": "unsupported", "scope": "values",
                    "detail": "the turns of loops written on one line could not be followed",
                })

        def unwatch_loops(line: int | None = None) -> None:
            """Remove the stops inside the loops of ``line``, or all of them."""
            numbers = [n for n, (at, _) in loop_stops.items() if line is None or at == line]
            if numbers:
                sess.cmd("-break-delete " + " ".join(numbers))
                for number in numbers:
                    del loop_stops[number]

        exit_stops: list[str] = []  # breakpoints where the process starts to end

        def watch_exit() -> None:
            """``exit`` runs when main returns too: past it, loop stops would only
            record the destructors of globals."""
            names = ("exit", "_exit", "_Exit", "quick_exit")
            for records in sess.cmd_many([f"-break-insert --qualified {name}" for name in names]):
                for record in records:
                    bkpt = (record.get("results") or {}).get("bkpt")
                    if isinstance(bkpt, dict) and bkpt.get("number"):
                        exit_stops.append(str(bkpt["number"]))

        after_stops: list[str] = []  # in code that may still run after main returned

        def watch_after_main() -> None:
            """Breakpoints in the program's destructors. Its exit handlers already stop."""
            names = {f"{name}::~{name}" for name in re.findall(r"~([A-Za-z_]\w*)\s*\(", src_text)}
            for records in sess.cmd_many([f"-break-insert {name}" for name in sorted(names)]):
                for record in records:
                    bkpt = (record.get("results") or {}).get("bkpt")
                    if isinstance(bkpt, dict) and bkpt.get("number"):
                        after_stops.append(str(bkpt["number"]))

        # ``abort`` leaves only an exit status on Windows: the call has to be seen.
        abort_stops: list[str] = []

        def watch_abort() -> None:
            for record in sess.cmd("-break-insert --qualified abort"):
                bkpt = (record.get("results") or {}).get("bkpt")
                if isinstance(bkpt, dict) and bkpt.get("number"):
                    abort_stops.append(str(bkpt["number"]))

        def at_abort(stop: dict[str, Any] | None) -> bool:
            return str(((stop or {}).get("results") or {}).get("bkptno") or "").split(".")[0] in abort_stops

        def drop_all_stops() -> None:
            """Let the program run to its end; a stop would leave it unfinished.
            The one on ``abort`` stays: it is passed, and says how the run ended."""
            nonlocal aborted
            aborted = aborted or at_abort(sess.last_stopped)
            sess.cmd("-break-delete")
            abort_stops.clear()
            if lang in {"c", "cpp"}:
                watch_abort()
            after_stops.clear()
            loop_stops.clear()
            exit_stops.clear()

        exited_by_call = False
        cut_short = False  # the recording ends while the program still runs
        if lang in {"c", "cpp"} and not gdb_failed and not exited_immediately:
            watch_one_line_loops()
            watch_exit()
            watch_abort()

        steps = 0
        current = recs
        recovered = False
        cached_frames: list[dict[str, Any]] = []
        last_signal = ""
        last_fault: int | None = None  # Windows: the exception code at that signal
        last_fn = ""
        last_depth: str | None = None
        # ``deadline`` stops the program (--timeout); recording stops at ``record_end``, the earlier.
        deadline = None if limits.timeout is None else started + limits.timeout
        ends = [t for t in (deadline, None if limits.record is None else started + limits.record) if t is not None]
        record_end = min(ends) if ends else None
        timed_out = False
        main_thread: str | None = None  # the thread of the first stop: the only one recorded
        lanes_reported = False

        def other_threads_gap(detail: str) -> None:
            nonlocal lanes_reported
            if not lanes_reported:
                lanes_reported = True
                log.add("gap", "observed", {"lane": 0, "reason": "unsupported", "scope": "lanes", "detail": detail})

        def stop_program() -> None:
            """The hard limit: the program is ended where it is."""
            nonlocal timed_out
            timed_out = True
            log.add("gap", "observed", {
                "lane": 0, "reason": "timeout", "scope": "events",
                "detail": f"timeout={limits.timeout:g}s expired; the program was stopped",
            })
            if sess.inferior_pid is not None:
                kill_process(sess.inferior_pid)  # the debugger does not read a command while it runs

        def run_to_end() -> None:
            """Run on with no stops, at the program's own speed. How it ends is how the run ends."""
            nonlocal exit_code, uncaught, last_signal, last_fault, aborted
            sess.record_until = None
            if not sess.resync(deadline):
                if deadline is not None and time.monotonic() >= deadline:
                    stop_program()
                return
            if not sess.ended:
                drop_all_stops()
                if main_thread:  # a thread that ended while selected cannot be resumed from
                    sess.cmd(f"-thread-select {main_thread}")
            stop = sess.last_stopped
            while not sess.ended:
                command = "-exec-continue"
                if _stop_reason(stop) == "signal-received":
                    name = str(((stop or {}).get("results") or {}).get("signal-name") or "")
                    if sess.interrupts and name == ("SIGTRAP" if os.name == "nt" else "SIGINT"):
                        sess.interrupts -= 1  # our own interrupt, not the program's doing
                    else:
                        fault = _exception_field(sess, "ExceptionCode") if os.name == "nt" else None
                        if fault is not None and _runtime_would_resume(fault, _exception_field(sess, "ExceptionFlags")):
                            command = '-interpreter-exec console "signal 0"'
                        else:
                            if name == "?" and str(_stop_frame(stop).get("func") or "").endswith("abort"):
                                name = "SIGABRT"
                            last_signal, last_fault = name, fault
                records = sess.continue_until_stop(command, deadline)
                if records is None:
                    stop_program()
                    return
                stop = last_stop(records)
                if stop is None:
                    break  # the debugger could not resume, or is gone
                aborted = aborted or at_abort(stop)
            how = next((r for r in sess.ended if r.get("kind") == "*"), None)
            code = _exit_from(sess.ended)
            if code is not None:
                exit_code = code
            if _stop_reason(how) == "exited-signalled":
                uncaught = True
                last_signal = str(((how or {}).get("results") or {}).get("signal-name") or last_signal or "SIGABRT")
            if last_signal and (uncaught or exit_code):
                uncaught = True
                exit_code = _fatal_status(last_signal, last_fault, exit_code)
            if exit_code and b"terminate called" in sess.stderr_tail:
                uncaught = True  # abort() on Windows ends with a status, not a signal

        sess.record_until = record_end
        spent = False
        try:
            while steps < MAX_STEPS and not gdb_failed and not exited_immediately:
                if record_end is not None and time.monotonic() >= record_end:
                    raise RecordingSpent
                stop = last_stop(current)
                reason = _stop_reason(stop)
                results = (stop.get("results") or {}) if stop else {}
                queries_before = queries[0]
                mark = len(log.events)
                if reason in {"exited-normally", "exited", "exited-signalled"} or _exit_from(current) is not None:
                    maybe = _exit_from(current)
                    if maybe is not None:
                        exit_code = maybe
                    if reason == "exited-signalled":
                        uncaught = True
                    if last_signal and (uncaught or exit_code):
                        uncaught = True
                        exit_code = _fatal_status(last_signal, last_fault, exit_code)
                    break
                on_thread = str(results.get("thread-id") or "")
                main_thread = main_thread or on_thread or None
                if on_thread and on_thread != main_thread and not cut_short:
                    other_threads_gap("another thread ran; recording stopped there and the program ran to its end")
                    cut_short = True
                    run_to_end()
                    break
                if last_error(current) and not stop:
                    # finish in the outermost frame. Recover once; a second error
                    # means stepping cannot proceed, and looping here never returns.
                    msg = last_error(current) or ""
                    if not recovered and ("outermost" in msg.lower() or "not meaningful" in msg.lower()):
                        recovered = True
                        current = resume_to_user_line()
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

                if str(results.get("bkptno") or "").split(".")[0] in after_stops:
                    log.add("gap", "observed", {
                        "lane": 0, "reason": "unsupported", "scope": "values",
                        "detail": "what destructors run after main returned do is not recorded",
                    })
                    drop_all_stops()
                    current = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
                    steps += 1
                    continue

                if at_abort(stop):
                    aborted = True
                    current = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
                    steps += 1
                    continue

                if str(results.get("bkptno") or "").split(".")[0] in exit_stops:
                    # With a frame of the program still on the stack, the program
                    # called it; without one, main has returned.
                    frames = list_frames()
                    if user_stack(frames):
                        sync_frames(frames, stop)
                        exited_by_call = True
                        if cxx_destructors or re.search(r"\b(?:atexit|at_quick_exit)\s*\(", src_text):
                            log.add("gap", "observed", {
                                "lane": 0, "reason": "unsupported", "scope": "values",
                                "detail": "what destructors and atexit handlers do during exit() is not recorded",
                            })
                        drop_all_stops()
                    else:
                        unwatch_loops()
                        sess.cmd("-break-delete " + " ".join(exit_stops))
                        exit_stops.clear()
                        watch_after_main()
                    current = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
                    steps += 1
                    continue

                number = str(results.get("bkptno") or "")
                range_stepi[0] = False
                loop_text = _code(src_lines[loop_stops[number][0] - 1]) if number in loop_stops and lang in {"c", "cpp"} else ""
                if loop_text and _REFERENCE_RANGE.search(loop_text):
                    line_no_of_loop = loop_stops[number][0]
                    if line_no_of_loop not in range_by_value:
                        loop_head = _RANGE_FOR.search(loop_text)
                        shown = "".join(str(r.get("text") or "") for r in sess.cli(f"whatis {loop_head[1]}")
                                        if r.get("kind") == "~") if loop_head else ""
                        held = shown.partition("type = ")[2].strip()
                        range_by_value[line_no_of_loop] = bool(held)
                    if not range_by_value[line_no_of_loop]:
                        if line_no_of_loop not in range_gapped:
                            range_gapped.add(line_no_of_loop)
                            log.add("gap", "observed", {
                                "lane": 0, "reason": "unsupported", "scope": "values",
                                "detail": f"the variable of a range-for on line {line_no_of_loop} names an element of the range and is not "
                                          "recorded for every turn",
                            })
                if loop_text and _RANGE_FOR.search(loop_text) and (not _REFERENCE_RANGE.search(loop_text) or range_by_value.get(loop_stops[number][0])):
                    shared = sum(1 for at, _ in loop_stops.values() if at == loop_stops[number][0]) > 1
                    leaves = re.search(r"\b(?:break|return|goto|throw)\b", loop_text)
                    if (shared or leaves) and loop_stops[number][0] not in range_gapped:
                        range_gapped.add(loop_stops[number][0])
                        log.add("gap", "observed", {
                            "lane": 0, "reason": "unsupported", "scope": "values",
                            "detail": f"the variable of a range-for on line {loop_stops[number][0]} is not recorded for every "
                                      "turn: the line holds another loop, or its body can leave the loop early",
                        })
                    # Only one loop on the line has a variable read at its jump back, and the others
                    # are followed as before. Every stop of that one is a body done, the last included.
                    range_stepi[0] = not shared and _RANGE_FOR.search(loop_text) is not None
                if range_stepi[0]:
                    pass
                elif number in loop_stops:
                    # The stop is on the jump back, before it is decided. Only a
                    # jump taken is another turn: the last test ends the loop.
                    stepped = go("-exec-step-instruction")
                    if _ptr_int(str(_stop_frame(last_stop(stepped)).get("addr") or "")) != loop_stops[number][1]:
                        current = stepped
                        steps += 1
                        continue
                    sess.ready.clear()  # what rode with the step describes the next instruction, not this stop

                # Return value of a just-finished function
                if reason == "function-finished":
                    rv = results.get("return-value")
                    # The finished function is the one that left; infer from previous top.
                    # Ignore library return values (Rust fmt structs, etc.) that land
                    # while a user caller is still the top user frame.
                    # Stepping out of library code also finishes a function; that
                    # value belongs to the library, not to a user frame.
                    if user_finish[0] and last_user_stack and rv is not None:
                        left = last_user_stack[0]
                        result_type = ""
                        if results.get("gdb-result-var"):
                            shown = "".join(
                                str(r.get("text") or "") for r in sess.cli(f"whatis {results['gdb-result-var']}")
                                if r.get("kind") == "~"
                            )
                            result_type = shown.partition("type = ")[2].strip()
                        parsed = returned_value(str(rv), result_type)
                        if parsed is None and result_type:
                            parsed = compound_return(
                                results["gdb-result-var"], result_type, left,
                                user_site().get("loc") or loc_of(_stop_frame(stop) or {}),
                            )
                        if parsed is not None:
                            pending_return[left] = parsed

                # C++ exception catchpoints
                if exception_kind == "cpp":
                    # catch-type may be in results or in bkpt; also func __cxa_throw
                    if "exception" in json.dumps(results).lower() or str(results.get("reason") or "") == "breakpoint-hit":
                        frame = _stop_frame(stop)
                        func = _fn_stem(frame.get("func"))
                        # also scan raw
                        raw_join = json.dumps(results)
                        if "exception throw" in raw_join or func in {"__cxa_throw", "__cxa_rethrow"} or "catch-type" in raw_join and "throw" in raw_join:
                            unwinding[0] = True
                            if not raised:
                                exc = {"type": "exception", "msg": "throw"}
                                log.add("exc.raise", "observed", {"lane": 0, "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0, **user_site(), "exc": exc})
                                raised = True
                        if "exception caught" in raw_join or func in {"__cxa_begin_catch"} or "catch-type" in raw_join and "catch" in raw_join:
                            # With no handler, the throw routine itself "catches" the
                            # exception on its way to std::terminate.
                            callers = list_frames()
                            stems = [_fn_stem(caller.get("func")) for caller in callers]
                            # A runtime without debug symbols shows only std::terminate.
                            terminating = any(str(caller.get("func") or "").split("(")[0] in
                                              {"std::terminate", "__cxxabiv1::__terminate"} for caller in callers)
                            if stems[1:2] in (["__cxa_throw"], ["__cxa_rethrow"]) or terminating:
                                uncaught = True
                            elif not handled:
                                log.add("exc.handled", "observed", {"lane": 0, "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0, **user_site(), "exc": {"type": "exception"}})
                                handled = True
                    # Uncaught C++: do not next/finish through std::terminate (GDB 17
                    # can hang each step for run_timeout). Keep -exec-continue until
                    # the process actually exits — one continue only reaches the next
                    # catchpoint / SIGABRT stop, and killing there forces status 1
                    # instead of abort (-6) or a custom terminate _Exit.
                    #
                    # Root cause of CI boom.cpp 120s hangs: this drain used to ignore
                    # ALGOVERSE_RUN_TIMEOUT and could burn up to 64 × run_timeout (15s)
                    # on hung continues before returning. Honour the wall-clock deadline
                    # and use a short per-continue timeout so a stuck GDB cannot
                    # monopolise the Playwright budget.
                    if uncaught:
                        unwatch_loops()
                        finished = False
                        drain_timeout = min(run_timeout, 3.0) if deadline is not None else min(run_timeout, 5.0)
                        for _ in range(64):
                            if deadline is not None and time.monotonic() > deadline:
                                timed_out = True
                                break
                            try:
                                current = sess.cmd("-exec-continue", running=True, timeout=drain_timeout)
                            except (OSError, ValueError):  # the debugger's pipe is gone
                                current = []
                            maybe = _exit_from(current)
                            stop_now = last_stop(current)
                            reason_now = _stop_reason(stop_now)
                            if reason_now == "signal-received":
                                last_signal = str(((stop_now or {}).get("results") or {}).get("signal-name") or last_signal or "SIGABRT")
                                continue
                            if reason_now == "exited-signalled":
                                exit_code = _fatal_status(
                                    str(((stop_now or {}).get("results") or {}).get("signal-name") or last_signal or "SIGABRT"),
                                    last_fault,
                                    maybe if maybe is not None else exit_code,
                                )
                                finished = True
                                break
                            if reason_now in {"exited-normally", "exited"} or maybe is not None:
                                if maybe is not None:
                                    exit_code = maybe
                                finished = True
                                break
                            if not stop_now and not current:
                                break
                        if not finished:
                            try:
                                sess.cli("kill")
                            except (OSError, ValueError):  # the pipe is gone; closing the session ends the program
                                pass
                            if timed_out:
                                pass  # session.end outcome set below from timed_out
                            elif not exit_code:
                                exit_code = _fatal_status(last_signal or "SIGABRT", last_fault, 0) if last_signal else 1
                        break
                elif exception_kind == "rust":
                    frame = _stop_frame(stop)
                    func = str(frame.get("func") or "")
                    if "begin_panic" in func and not raised:
                        exc = {"type": "panic", "msg": "panic"}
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
                                "exc": {"type": "panic", "msg": "panic"},
                            })
                            raised = True
                        log.add("exc.handled", "observed", {
                            "lane": 0,
                            "fr": frames_open.get(last_user_stack[0], 0) if last_user_stack else 0,
                            "loc": {"f": 1},
                            "exc": {"type": "panic"},
                        })
                        handled = True

                if reason == "signal-received":
                    # Observed OS signal, not a language exception. Do not invent exc.raise
                    # for C; continue so a handler (if any) can run.
                    fault = _exception_field(sess, "ExceptionCode") if os.name == "nt" else None
                    if fault is not None and _runtime_would_resume(fault, _exception_field(sess, "ExceptionFlags")):
                        current = sess.cmd('-interpreter-exec console "signal 0"', running=True, timeout=run_timeout)
                        steps += 1
                        continue
                    last_signal = str(results.get("signal-name") or "")
                    # GDB cannot name the fast-fail that the newer Windows runtime raises from abort().
                    if last_signal == "?" and str(_stop_frame(stop).get("func") or "").endswith("abort"):
                        last_signal = "SIGABRT"
                    last_fault = fault
                    current = sess.cmd("-exec-continue", running=True, timeout=run_timeout)
                    steps += 1
                    continue

                stop_fr = _stop_frame(stop)
                fn = str(stop_fr.get("func") or "")
                place = (fn, str(stop_fr.get("line") or ""))
                if place_now[0] is not None:
                    history[place_now[0]] = dict(asked)
                    follows[place_now[0]] = place
                asked.clear()
                place_now[0] = place
                expected_here = list(history.get(place, {}))
                memo.serve(fn, expected_here, sess)
                sess.prefetch([c for c in expected_here if c not in sess.ready][:400])  # what the resume did not bring
                # Recursion keeps the function name, so the depth decides whether
                # the cached stack is still the live one.
                depth = stack_depth()
                if not cached_frames or fn != last_fn or depth is None or depth != last_depth:
                    joined = None
                    if depth and depth.isdigit() and len(cached_frames) > _DEEP_STACK and int(depth) > _DEEP_STACK:
                        joined = splice_frames(list_frames(_TOP_FRAMES), cached_frames, int(depth))
                    cached_frames = joined or list_frames()
                    last_fn, last_depth = fn, depth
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
                if return_candidate is not None:
                    fn_name, fn_value = return_candidate
                    new_users = user_stack(frames)
                    new_top = stack_keys(new_users)
                    still_here = fn_name in new_top  # entering a callee is not leaving
                    # GDB often stops on the closing brace after a return on the
                    # same line as a condition. That brace is still this function.
                    brace = bool(new_users) and source_line(new_users[0]).strip() in {"}", "};"}
                    if not still_here:
                        if fn_name not in pending_return:
                            pending_return[fn_name] = fn_value
                        return_candidate = None
                    elif not brace or new_top[0] != fn_name:
                        return_candidate = None
                # A call can return and the next one start at the same depth without
                # a stop in the caller between them. The start of the new one shows it.
                hit = str(((stop or {}).get("results") or {}).get("bkptno") or "")
                again = user_stack(frames)
                # A stop in library code is not a call, though a breakpoint on
                # ``empty`` also lands in ``std::vector::empty``.
                if (hit in entry_breakpoints and again and last_user_stack
                        and is_user_frame(frames[0], user_files)
                        and stack_keys(again)[0] == last_user_stack[0]
                        and re.search(r"\breturn\b|^\s*\}", previous_line[0])):
                    if return_candidate is not None and return_candidate[0] == last_user_stack[0]:
                        pending_return.setdefault(*return_candidate)
                        return_candidate = None
                    sync_frames(frames[frames.index(again[1]):] if len(again) > 1 else [], None)

                # A stop with no user frame (library code, or a stack the debugger
                # cannot walk) says nothing about which frames returned.
                users = sync_frames(frames, stop) if user_stack(frames) else []
                if users and results.get("reason") != "breakpoint-hit":
                    unwinding[0] = False  # running user code again
                top_user = users[0] if users else None
                current_frame = frames[0] if frames else _stop_frame(stop)
                in_user = bool(current_frame and is_user_frame(current_frame, user_files))

                detour = lang in {"c", "cpp"} and in_user and top_user is not None and detour_to_end(
                    src_lines, str(top_user.get("func") or ""),
                    last_line_at.get(frames_open.get(stack_keys(users)[0], 0)), int(top_user.get("line") or 0),
                )
                if in_user and top_user and not detour:
                    scope[0] = str(top_user.get("func") or "")
                    fr_id = frames_open.get(stack_keys(users)[0], 0)
                    loc = loc_of(top_user)
                    line_no = loc.get("l")
                    note_blocks(fr_id, int(line_no or 0))
                    executed = ""
                    reread: set[str] = set()
                    # GDB shows a store only at a later stop, so it belongs to the
                    # line this frame was last on, not to the one about to run.
                    ran_line = last_line_at.get(fr_id) if lang in {"c", "cpp"} else None
                    stored = {**loc, "l": ran_line} if ran_line else loc
                    # A turn of a one-line loop: the line ran again without being left.
                    turn = bool(line_no) and loop_stops.get(number, (None, 0))[0] == line_no
                    came_from = last_line_at.get(fr_id)
                    if line_no and (turn or last_line_at.get(fr_id) != line_no):
                        prev = last_line_at.get(fr_id)
                        if lang in {"c", "cpp"} and prev and 1 <= prev <= len(src_lines):
                            executed = src_lines[prev - 1]
                            if turn and prev == line_no:
                                executed = through_loop(executed)
                            written.setdefault(fr_id, set()).update(names_written(executed))
                            if not _CONDITIONAL.search(_code(executed)):
                                sure.setdefault(fr_id, set()).update(names_written(executed))
                            if range_by_value.get(prev) is False:
                                # Its variable names an element and was not read for every turn (a gap says so):
                                # read mid-turn it would show memory that is not the element.
                                written[fr_id].difference_update(_RANGE_FOR.findall(_code(src_lines[prev - 1])))
                            if range_stepi[0] and turn and not range_hits.get((fr_id, int(line_no)), 0):
                                # The first stop is before the body has run: the variable holds nothing yet.
                                written[fr_id].difference_update(_RANGE_FOR.findall(_code(executed)))
                            reread = line_idents(executed)
                            ran.setdefault(fr_id, set()).update(reread)
                        if lang in {"c", "cpp"} and not turn:  # a turn declares nothing anew
                            written.get(fr_id, set()).difference_update(
                                unset_on_arrival(source_line(top_user), prev is None or prev < line_no))
                        last_line_at[fr_id] = line_no
                        pending_line[0] = loc
                        if not turn:
                            range_hits.pop((fr_id, int(line_no)), None)
                    else:
                        pending_line[0] = None
                    focus_line[0] = source_line(top_user)
                    variables = list_vars(focus_line[0], reread)
                    line_here = int(loc.get("l") or 0)
                    if line_here in inner_loop_names:
                        # What the body of a one-line loop declares is out of scope, or not yet written,
                        # where its turns are read: a value shown here would be a leftover or stale.
                        variables = [v for v in variables if str(v.get("name")) not in inner_loop_names[line_here]]
                        if line_here not in inner_reported:
                            inner_reported.add(line_here)
                            log.add("gap", "observed", {
                                "lane": 0, "reason": "unsupported", "scope": "values",
                                "detail": f"a variable declared inside a loop written on one line (line {line_here}) "
                                          "is not recorded",
                            })
                    if range_stepi[0] and turn:
                        range_hits[fr_id, line_here] = range_hits.get((fr_id, line_here), 0) + 1
                    if lang == "rust":
                        line_now = int(loc.get("l") or 0)
                        variables = [
                            v for v in variables
                            if str(v.get("arg")) in {"1", "true"}
                            or rust_declared(str(v.get("name") or ""), line_now)
                        ]
                        for var in variables:
                            if not str(var.get("name") or "__").startswith("__") and re.search(rf"\b{re.escape(str(var['name']))}\b", src_text):
                                locals_seen[fr_id, str(var["name"])] = str(var.get("type") or "type not reported")
                    if lang in {"c", "cpp"}:
                        listed = [str(v.get("name") or "") for v in variables]
                        line_now = int(loc.get("l") or 0)
                        seen_by = {
                            n: innermost_visible(n, line_now)
                            for n in listed if listed.count(n) > 1 and not n.startswith("__")
                        }
                        shadowed = {n for n, visible in seen_by.items() if visible is False}
                        for name in sorted(shadowed - reported_shadows):
                            reported_shadows.add(name)
                            log.add("gap", "observed", {
                                "lane": 0, "reason": "unsupported", "scope": "objects",
                                "detail": f"{name} is declared in two nested scopes; its values are not recorded there",
                            })
                        first: dict[str, dict[str, Any]] = {}  # GDB lists the innermost block first
                        for var in variables:
                            first.setdefault(str(var.get("name") or ""), var)
                        # None: none of them is declared yet, so there is nothing to record.
                        variables = [v for n, v in first.items() if n not in shadowed and seen_by.get(n, True)]
                        returning = turn or (came_from is not None and came_from > line_now)
                        # A call on a loop header returns to the header: nothing has ended.
                        if scopes is not None and (turn or came_from != line_now):
                            leave_scopes(fr_id, line_now, returning, stored)
                        variables = in_scope(fr_id, variables, line_now, came_from, turn)
                        if scopes is not None:
                            for var in variables:
                                name = str(var.get("name") or "")
                                made = declaration_of(name, line_now, returning)
                                if made is not None:
                                    declared_at.setdefault((fr_id, name), made)
                                    if made is not False:
                                        seen_declared.add((name, made))
                            if came_from is not None and came_from != line_now and not turn and not unwinding[0]:
                                note_passed(came_from, line_now, returning)
                    if turn:
                        # An array the loop is still filling for the first time holds
                        # whatever was on the stack: it is read once the line is done.
                        filling = line_idents(executed) - set(_RANGE_FOR.findall(_code(executed))) if range_stepi[0] else line_idents(executed)
                        variables = [
                            v for v in variables
                            if not (array_type(str(v.get("type") or ""))[1] and v.get("name") in filling
                                    and f"{fr_id}:{v.get('name')}" not in objects
                                    and not graph.bound(fr_id, str(v.get("name"))))
                        ]
                    hidden = element_vars.get(int(loc.get("l") or 0), set()) if range_by_value.get(int(loc.get("l") or 0)) is not True else set()
                    here = int(loc.get("l") or 0)
                    if lang in {"c", "cpp"} and range_hits.get((fr_id, here), 0) <= 1 and any(at == here for at, _ in loop_stops.values()):
                        # The first two stops of a loop written on one line (arriving, and the first jump) are before its variable is bound.
                        hidden = hidden | set(_RANGE_FOR.findall(_code(src_lines[here - 1] if 0 < here <= len(src_lines) else "")))
                    if hidden:
                        variables = [v for v in variables if v.get("name") not in hidden]
                    # var.set for scalar ints
                    for item in variables:
                        name = str(item.get("name") or "")
                        if not name or name.startswith("__") or item.get("arg") in {"1", 1, "true", True}:
                            # still snapshot arrays even if args
                            pass
                    snapshot_arrays(fr_id, variables, stored, executed, int(loc.get("l") or 0))
                    if lang in {"c", "cpp"}:
                        # A local pointer is followed only once a line has written
                        # it; before that it holds whatever was on the stack.
                        # An object held by value or by reference exists from its
                        # declaration on, like any other local.
                        if lang == "cpp" and is_constructor(str(top_user.get("func") or "")):
                            own = next((_POINTER_VALUE.match(str(v.get("value") or "")) for v in variables
                                        if v.get("name") == "this"), None)
                            if own:
                                graph.constructing(fr_id, int(own[1], 16),
                                                   written.get(fr_id, set()) | member_initialisers(executed))
                        graph.snapshot(fr_id, [
                            (str(v.get("name")), str(v.get("type") or ""), str(v.get("value") or ""))
                            for v in variables
                            if str(v.get("arg")) in {"1", "true"}
                            or (v.get("name") in written.get(fr_id, ())
                                if str(v.get("type") or "").rstrip().endswith(("*", "* const"))
                                else constructed(fr_id, str(v.get("name")), int(loc.get("l") or 0)))
                        ], stored, [
                            g for g in user_globals
                            if not book.kind(array_type(g[1])[0]) and not array_type(g[1])[0].startswith("std::")
                        ], frozenset(names_written(executed)) if executed else frozenset())
                    for item in variables:
                        name = str(item.get("name") or "")
                        if not name or name.startswith("__"):
                            continue
                        is_arg = str(item.get("arg")) in {"1", "true"}
                        raw = str(item.get("value") or "").strip()
                        key = f"var:{fr_id}:{name}"
                        if lang in {"c", "cpp"} and (is_arg or constructed(fr_id, name, int(loc.get("l") or 0))
                                                    or name in written.get(fr_id, ())):
                            type_text = str(item.get("type") or "")
                            lambda_here = "{...}" in type_text and re.search(rf"\b{re.escape(name)}\s*=\s*\[", src_text)
                            if is_handle(type_text) or lambda_here:
                                handles_skipped[0] = True
                            elif name != "this":  # its object is recorded through the object graph
                                locals_seen[fr_id, name] = type_text
                        pointer_type = bare_type(str(item.get("type") or ""))
                        if lang in {"c", "cpp"} and pointer_type.endswith("*") and (is_arg or name in written.get(fr_id, ())):
                            pointer_held = _POINTER_VALUE.match(raw)
                            pointed = None
                            if pointer_held and not int(pointer_held[1], 16):
                                pointed = {"t": "none"}
                            elif pointer_held and pointer_held[2] and pointer_type == "char *":
                                pointed = enc_value(parse_gdb_value(pointer_held[2]))
                            elif pointer_held and pointer_type.count("*") == 1 and lang == "cpp" and name != "this":
                                target = pointer_type[:-1].strip()
                                if target.startswith("std::"):
                                    pointed = shared_container(int(pointer_held[1], 16), target, f"*{name}", fr_id, stored)
                                elif (owner := places.find(int(pointer_held[1], 16), canonical(target))) in objects:
                                    pointed = {"t": "ref", "oid": objects[owner]["oid"]}
                            if pointed is not None:
                                if objects.get(key) != json.dumps(pointed):
                                    objects[key] = json.dumps(pointed)
                                    log.add("var.set", "observed", {
                                        "lane": 0, "fr": fr_id, "loc": stored, "scope": "local", "name": name, "v": pointed,
                                    })
                                continue
                        kind = typed_kind(str(item.get("type") or ""), raw)
                        if kind:
                            assigned = is_arg or name in written.get(fr_id, ())
                            value = scalar_value(raw, kind) if assigned else None
                            encoded = {"t": "none"} if value is None else enc_value(value)
                            if assigned and value is None:  # it holds something that could not be read
                                encoded = {"t": "opaque", "type": str(item.get("type") or "")}
                            shown_key = json.dumps(encoded)
                            if objects.get(key) != shown_key:
                                objects[key] = shown_key
                                log.add("var.set", "observed", {
                                    "lane": 0, "fr": fr_id, "loc": stored, "scope": "local",
                                    "name": name, "v": encoded,
                                })
                            continue
                        if lang == "rust" and str(item.get("type") or "") in {"bool", "char", "f32", "f64"}:
                            scalar: Any = None
                            if str(item.get("type")) == "char":
                                codepoint = raw.split(" ", 1)[0]
                                scalar = chr(int(codepoint)) if codepoint.isdigit() and int(codepoint) < 0x110000 else None
                            elif str(item.get("type")) == "bool":
                                scalar = {"true": True, "false": False}.get(raw)
                            else:
                                scalar = scalar_value(raw, "double")
                            if scalar is not None:
                                encoded = enc_value(scalar)
                                if objects.get(key) != json.dumps(encoded):
                                    objects[key] = json.dumps(encoded)
                                    log.add("var.set", "observed", {
                                        "lane": 0, "fr": fr_id, "loc": stored, "scope": "local", "name": name, "v": encoded,
                                    })
                            continue
                        if lang == "rust" and raw.startswith(("alloc::", "std::", "core::")):
                            continue
                        parsed = parse_gdb_value(raw)
                        # Stack garbage and debugger placeholders are not algorithm state.
                        # Only scalar integers are gated: containers stay on the array path.
                        unavailable = raw.startswith("<") and raw.endswith(">")
                        unread = (
                            lang in {"c", "cpp"}
                            and isinstance(parsed, int)
                            and not is_arg
                            and name not in written.get(fr_id, ())
                        )
                        if unavailable or unread:
                            if objects.get(key) != "uninit":
                                objects[key] = "uninit"
                                log.add("var.set", "observed", {
                                    "lane": 0, "fr": fr_id, "loc": stored, "scope": "local",
                                    "name": name, "v": {"t": "none"},
                                })
                            continue
                        if isinstance(parsed, int):
                            was = objects.get(key)
                            if was != parsed:
                                objects[key] = parsed
                                log.add("var.set", "observed", {
                                    "lane": 0, "fr": fr_id, "loc": stored, "scope": "local",
                                    "name": name, "v": enc_value(parsed),
                                })
                        else:
                            parsed_text: Any = parsed if isinstance(parsed, str) and len(raw) >= 2 and raw[0] == '"' and raw[-1] == '"' else None
                            if parsed == NOT_TEXT or parsed == CUT_TEXT:
                                parsed_text = parsed
                            if parsed_text is None and lang in {"c", "cpp"}:
                                parsed_text = libstd_string(raw)
                            if lang in {"c", "cpp"} and not is_arg and not constructed(fr_id, name, int(loc.get("l") or 0)):
                                parsed_text = None
                            if parsed_text is not None and objects.get(key) != parsed_text:
                                objects[key] = parsed_text
                                log.add("var.set", "observed", {
                                    "lane": 0, "fr": fr_id, "loc": stored, "scope": "local",
                                    "name": name, "v": enc_value(parsed_text),
                                })
                    if pending_line[0] is not None:
                        # After the snapshot, so a comparison on this line sees the values
                        # the debugger is showing for it.
                        log.add("line", "observed", {"lane": 0, "fr": fr_id, "loc": pending_line[0]})
                        pending_line[0] = None

                if reason == "function-finished":
                    credit_callee(log.events, mark)

                turned = loop_stops.get(number, (None, 0))[0]
                if turned:
                    loop_turns[turned] = loop_turns.get(turned, 0) + 1
                    loop_queries[turned] = loop_queries.get(turned, 0) + queries[0] - queries_before
                    if loop_queries[turned] >= MAX_LOOP_QUERIES:
                        unwatch_loops(turned)
                        capped.add(turned)
                        log.add("gap", "observed", {
                            "lane": 0, "reason": "max_events", "scope": "events",
                            "detail": f"the loop written on one line (line {turned}) is not recorded turn by turn "
                                      "any further: reading what it holds at every turn became too costly",
                        })
                    elif loop_turns[turned] == MAX_LOOP_TURNS:
                        unwatch_loops(turned)
                        capped.add(turned)
                        log.add("gap", "observed", {
                            "lane": 0, "reason": "max_events", "scope": "events",
                            "detail": f"only the first {MAX_LOOP_TURNS} turns of the loop written on one line "
                                      f"(line {turned}), counted over all its runs, are recorded",
                        })

                # Decide the next debugger command
                steps += 1
                if in_user and top_user is not None:
                    text = source_line(top_user).strip()
                    if lang in {"c", "cpp"}:
                        if _ALLOCATES.search(text) or _LIBRARY_ALLOCATES.search(text):
                            graph.allocating()
                            here = int(loc_of(top_user).get("l") or 0)
                            fr_here = frames_open.get(last_user_stack[0], 0) if last_user_stack else 0
                            unsized: list[str] = []
                            sized = new_blocks(text, evaluate, unsized)
                            may_skip = bool(_CONDITIONAL.search(_code(text)))
                            blocks_due.extend((fr_here, here, target, size, held_at(target) if may_skip else None,
                                               graph.births) for target, size in sized)
                            if unsized:
                                alloc_gap("an allocation whose size could not be read before the line ran")
                            # An allocation that is not ``name = new T`` (``v.push_back(new T)``, ``return new T``,
                            # ``f(new T)``) has no address to follow. That only misleads once memory is released,
                            # because only then can an address be reused: so the gap is said when a release happens.
                            bare = re.sub(r'//.*|"(?:\\.|[^"\\])*"', "", text)
                            if len(_ALLOCATES.findall(bare)) > len(_NEW_BLOCK.findall(bare)):
                                pending_alloc[0] = "an allocation whose address is not stored into a variable the tracer can follow"
                        released = released_by(text, evaluate)
                        if released is None and not untracked_release[0]:
                            untracked_release[0] = True
                            log.add("gap", "observed", {
                                "lane": 0, "reason": "unsupported", "scope": "objects",
                                "detail": "memory released inside a one-line loop is not tracked; "
                                          "values read from it afterwards are not the program's",
                            })
                        if released and pending_alloc[0]:
                            alloc_gap(pending_alloc[0])
                        for expression in released or []:
                            address = _ptr_int(evaluate(expression))
                            if address and not graph.release(address) and re.search(r"\bdelete\s*\[", text):
                                if not untracked_array[0] and graph.holds_objects():
                                    untracked_array[0] = True
                                    log.add("gap", "observed", {
                                        "lane": 0, "reason": "unsupported", "scope": "objects",
                                        "detail": "an array was released whose length was not seen; which "
                                                  "objects died with it is not known",
                                    })
                    previous_line[0] = text
                    # The statement must be the only way the line leaves the function:
                    # ``return x;``, alone or behind one condition.
                    returned = re.fullmatch(
                        r"(?:[^;{}]*\{)?\s*(?:(?:if\s*\(.*\)|else)\s*)?return\s+([^;]+);\s*\}?", text,
                    ) if len(re.findall(r"\breturn\b", text)) == 1 else None
                    if returned and last_user_stack:
                        expr = returned.group(1).strip()
                        literal = re.fullmatch(r"-?\d+", expr)
                        if literal or re.fullmatch(r"[A-Za-z_]\w*", expr):
                            raw_ret = expr if literal or expr in {"true", "false"} else evaluate(expr)
                            value = returned_value(
                                raw_ret or "",
                                declared_return(str(top_user.get("func") or ""), int(loc_of(top_user).get("l") or 0))
                                if lang in {"c", "cpp"} else "",
                            )
                            if value is None and lang in {"c", "cpp"} and not literal:
                                value = compound_return(expr, type_of(expr), last_user_stack[0], loc_of(top_user))
                            if value is not None:
                                return_candidate = (last_user_stack[0], value)
                    is_return = text.startswith("return") or text.startswith("return;")
                    if lang in {"c", "cpp"} and not is_return and len(users) > 1:
                        # A whole body on one line, or the brace a return jumps to:
                        # finishing from either gives the returned value.
                        is_return = bool(
                            re.fullmatch(r"[^;{}]*\{(?:[^{}]*;)?\s*return\b[^;{}]*;\s*\}", text)
                            and len(re.findall(r"\breturn\b", text)) == 1
                            and (_heads_function(text, str(top_user.get("func") or "")) or (
                                # ``{ return x; }`` alone below its header is the body too.
                                text.startswith("{")
                                and closes_function(str(top_user.get("func") or ""), int(loc_of(top_user).get("l") or 0))))
                        ) or (
                            text.startswith("}")
                            and closes_function(str(top_user.get("func") or ""), int(loc_of(top_user).get("l") or 0))
                        ) or bool(
                            # ``void f() { total++; }``: stepped, its writes would be seen in the
                            # caller, after it had run on. A one-line loop is stepped for its turns.
                            re.fullmatch(r"[^;{}]*\)[^;{}]*\{[^{}]*;[^{}]*\}", text)
                            and not re.search(r"\b(?:for|while|do)\b", text)
                            and _heads_function(text, str(top_user.get("func") or ""))
                        )
                    if lang == "cpp" and not is_return and len(users) > 1:
                        # An empty one-line constructor called from ``return T(...)``:
                        # stepping out of it can run on through the caller, whose
                        # value is then never read. Finish back into the caller.
                        is_return = bool(
                            re.fullmatch(r"[^;{}]*\)\s*(?::[^;{}]*)?\{\s*\}\s*;?", text)
                            and not _BLOCK_STATEMENT.match(text)
                            and re.search(r"\breturn\b[^;{}]*;\s*\}", source_line(users[1]))
                        )
                    if lang == "rust" and not is_return:
                        stem = frame_stem(top_user)
                        returned_line = loc_of(top_user).get("l")
                        if stem != "main" and returned_line and rust_ends.get(stem) == returned_line:
                            is_return = True
                    calls = set(re.findall(r"\b([A-Za-z_]\w*)\s*(?:<(?:[^;()<>]|<[^;()<>]*>)*>)?\s*\(", text))
                    # C++ reaches user code through lambdas, functors and
                    # operators that no definition pattern names; the skip
                    # rules keep stepping out of the library.
                    step_in = bool(calls & user_fns) or (lang == "cpp" and cxx_callbacks) or cxx_destructors
                    # A return that still has user code to run is stepped, not
                    # finished over, or `return f(n - 1)` records no recursion.
                    # With a breakpoint in every callee, ``finish`` stops there, and
                    # otherwise returns with this frame's value.
                    if is_return and bool(calls & (user_fns | lambda_names) - entry_points - lambda_names):
                        is_return = False
                    # Outermost user frame (typically main): continue through a return
                    if lang == "cpp" and not is_return and len(users) > 1:
                        func = str(top_user.get("func") or "")
                        is_return = ("lambda" in func or "operator()" in func) and len(
                            re.findall(r"\]\s*\([^()]*\)[^{;]*\{\s*return\b[^;{}]*;\s*\}", text)
                        ) == 1
                    if cxx_destructors:
                        is_return = False
                    user_finish[0] = is_return and len(users) > 1
                    here_line = int(loc_of(top_user).get("l") or 0)
                    leave_loop = loop_exits.get(here_line) if here_line in capped else None
                    if range_stepi[0]:
                        current = go("-exec-step-instruction")
                    elif leave_loop is not None:
                        # A line step would walk every remaining turn, instruction by
                        # instruction. This also stops if the function returns first.
                        current = go(f"-exec-until *{leave_loop:#x}")
                    elif is_return and len(users) <= 1:
                        current = go("-exec-continue")
                    elif is_return:
                        current = go("-exec-finish")
                    elif lang in {"c", "cpp"}:
                        current = go("-exec-step" if step_in else "-exec-next")
                    else:
                        command = "-exec-step" if step_in else "-exec-next"
                        current = sess.cmd(command, running=True, timeout=run_timeout)
                else:
                    # Library / trampoline: step out, or continue if finish is meaningless.
                    current = go("-exec-finish")
                    if last_error(current) and not last_stop(current):
                        current = resume_to_user_line()
            else:
                # Also reached when the loop never ran, after a failed start.
                if steps >= MAX_STEPS:
                    log.add("gap", "observed", {
                        "lane": 0,
                        "reason": "max_events",
                        "scope": "events",
                        "detail": f"stopped after {MAX_STEPS} debugger steps",
                    })
                    cut_short = True
                    run_to_end()
        except RecordingSpent:
            spent = True
        sess.record_until = None
        memo.report()
        if spent:
            cut_short = True
            if deadline is not None and time.monotonic() >= deadline:
                sess.resync(time.monotonic() + 2.0)  # what the program wrote is still to be passed on
                stop_program()
            else:
                log.add("gap", "observed", {
                    "lane": 0, "reason": "timeout", "scope": "events",
                    "detail": f"the recording budget ({limits.record:g}s) ended; "
                              "the program ran on untraced and what it did after that is not recorded",
                })
                run_to_end()
        if gdb_failed:
            # Stepping stopped, but the program can still finish and print.
            cut_short = True
            log.add("gap", "observed", {
                "lane": 0, "reason": "tracer_error", "scope": "events",
                "detail": "the debugger could not go on stepping",
            })
            run_to_end()

        # A worker can run from start to end without one stop inside it.
        if lang in {"c", "cpp"} and _STARTS_THREADS.search(_QUOTED_OR_COMMENT.sub(" ", src_text)):
            other_threads_gap("the program starts threads; only the first thread is recorded")

        graph.finish()
        unreturned: set[str] = set()
        entered: dict[int, dict[str, Any]] = {}
        for event in log.events:
            if event["k"] == "frame.enter":
                entered[event["fr"]] = event["fn"]
            elif event["k"] == "frame.exit" and event.get("how") == "return" and "v" not in event:
                entered_fn = entered.get(event["fr"]) or {}
                if entered_fn.get("name") != "main" and returns_a_value(int(entered_fn.get("line") or 1)):
                    unreturned.add(str(entered_fn.get("name")))
        for name in sorted(unreturned):
            log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "values",
                "detail": f"a return value of {name} was not observed",
            })
        if handles_skipped[0] or graph.handles_skipped:
            log.add("diag", "observed", {
                "level": "info", "code": "capture_scope", "component": "adapter",
                "message": "Iterators, function objects and streams are not recorded as values.",
                "hint": "What they refer to is recorded where it lives.",
                "data": {"category": "note", "certainty": "confirmed"},
            })
        bound: set[tuple[Any, str]] = set()
        for event in log.events:
            if event["k"] == "var.set":
                if event["v"].get("t") != "opaque" or event["v"] in (NOT_TEXT, CUT_TEXT):
                    bound.add((event.get("fr"), event["name"]))
            elif event["k"] == "frame.enter":
                bound.update((event["fr"], a["name"]) for a in event.get("args") or [] if a["v"].get("t") != "opaque")
        for name, type_text in sorted({(n, t) for (fr, n), t in locals_seen.items() if (fr, n) not in bound}):
            log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "objects",
                "detail": f"the local {name} ({type_text}) is not recorded",
            })
        for name, line in sorted(passed_unshown - seen_declared, key=lambda each: each[::-1]):
            log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "values",
                "detail": f"{name} is declared where its block ends at once (line {line}); "
                          "its values are not recorded",
            })
        global_names = {e["name"] for e in log.events if e["k"] == "var.set" and e.get("scope") == "global"}
        for name, type_text, _expr in user_globals:
            if name not in global_names:
                log.add("gap", "observed", {
                    "lane": 0, "reason": "unsupported", "scope": "objects",
                    "detail": f"the global {name} ({type_text}) is not recorded",
                })
        for kind in sorted(log.unread_text):
            log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "values",
                "detail": "a text longer than the debugger prints is shown as opaque" if kind == CUT_TEXT["type"]
                          else "a text holds bytes that are not UTF-8 and is shown as opaque",
            })
        if _UNRENDERED:
            log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "values",
                "detail": "a value the debugger printed as a composite (for example a map held inside a map) could not be decoded and is shown as opaque",
            })
            _UNRENDERED.clear()
        if never_read:
            unseen_names = ", ".join(sorted({name for _, name in never_read}))
            log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "values",
                "detail": f"the contents of these containers could not be read: {unseen_names}",
            })
        if lang in {"c", "cpp"}:
            for detail in packed_lines(src_lines, {e["loc"]["l"] for e in log.events if e.get("k") == "line"}):
                log.add("gap", "observed", {"lane": 0, "reason": "unsupported", "scope": "values", "detail": detail})
        if not catch_exceptions and exception_kind is None and lang == "c":
            log.add("gap", "observed", {
                "lane": 0,
                "reason": "unsupported",
                "scope": "events",
                "detail": "C has no language exceptions; this adapter does not invent them.",
            })
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(f"algoverse: ERROR tracer stopped: {type(exc).__name__}: {exc}. The recording is incomplete.\n")
        log.add("diag", "observed", {
            "level": "error",
            "code": "tracer_error",
            "message": str(exc),
            "component": "adapter",
            "data": {"category": "runtime", "certainty": "confirmed"},
        })
        log.add("gap", "observed", {
            "lane": 0, "reason": "tracer_error", "scope": "events", "detail": "the tracer stopped",
        })
        cut_short = True
        exit_code = exit_code or 1
    finally:
        try:
            sess.close()
        except (OSError, ValueError):  # everything recorded was read before this
            pass
        if relay is not None:
            relay.close()  # after the program has gone, so that all of it is read
        if tty_copy is not None:
            _emit_tty_stdout(tty_copy, tty_prefix)
            try:
                tty_copy.unlink()
            except OSError:
                pass
        if bridge is not None:
            bridge.close()

    uncaught = uncaught or (aborted and exit_code != 0)  # a handler may still end it cleanly

    # Frames still open when the program ended. After a cap, a timeout or a
    # tracer failure nobody saw them end, so nothing is said about them.
    for name, fr_id in [] if cut_short or timed_out else reversed(list(frames_open.items())):
        payload: dict[str, Any] = {"lane": 0, "fr": fr_id, "how": "unwind" if exited_by_call or uncaught else "return"}
        if exited_by_call:
            payload["x"] = {lang: {"exit": exit_code}}
        elif not uncaught and pending_return.get(name) is not None:
            payload["v"] = enc_value(pending_return[name])
        log.add("frame.exit", "observed", payload)

    log.add("lane.end", "observed", {"lane": 0})
    # A Rust panic that reaches the top ends the process with 101 and a report.
    if lang == "rust" and exit_code == 101 and b"panicked at" in sess.stderr_tail:
        uncaught = True
    if uncaught:
        outcome = "exception"
    if timed_out:
        outcome, exit_code = "timeout", 124
    # The C exception gap is a documented language limitation, not a truncated recording.
    if _clipped:
        log.add("gap", "observed", {
            "lane": 0, "reason": "unsupported", "scope": "values",
            "detail": f"only the first {MAX_ITEMS} elements of larger containers are recorded",
        })
    if not any(e.get("k") == "line" for e in log.events):
        log.add("gap", "observed", {
            "lane": 0, "reason": "tracer_error", "scope": "events",
            # What the debugger answered tells a missing breakpoint from a missing stop.
            "detail": f"no line of the program was observed (entry breakpoint: {'; then '.join(entry_said)}; first stop: {first_stop})",
        })
    captured, _CAPTURE = _CAPTURE, None
    if captured is not None and captured.any():
        captured.write_to(lambda k, p, f: log.add(k, p, f))
    outcome, complete = session_result(outcome, exit_code, log.events)
    log.add("session.end", "observed", {
        "outcome": outcome,
        "complete": complete,
        "events": len(log.events) + 1,
        "dropped": 0,
        "exit_code": exit_code,
    })
    log.save(out)
    if refused:
        _write_stderr(f"ERROR the debugger could not run the program\n{refused}\n".encode("utf-8"))
        return 2
    return int(exit_code)





def _whole_vector(evaluate, start: str, size: int) -> bool:
    """Whether ``size`` elements from ``start`` can really belong to a vector."""
    address = _ptr_int(evaluate(start))
    if address is None or address < 0x10000:
        return False
    room = _eval_int(evaluate, f"{start.rsplit('.', 1)[0]}._M_end_of_storage-{start}") if "_M_start" in start else None
    return (room is None or room >= size) and evaluate(f"*(({start})+{size - 1})") is not None


# How GDB starts a run of any character type: one string literal, not a list.
_STRING_LITERAL = ('"', "'", 'L"', "L'", 'u"', "u'", 'U"', "U'", 'u8"', "u8'")


def _read_run(evaluate, pointer: str, count: int) -> tuple[str, list[Any]] | None:
    """(printed, values) of ``count`` elements from ``pointer``, or None when they cannot all be read.

    A string literal drops a trailing NUL and can mangle bytes above 127, so a
    run printed as one is read again as numbers. The element's declared type
    turns them back into characters.
    """
    raw = evaluate(f"*({pointer})@{count}")
    if raw and raw.lstrip().startswith(_STRING_LITERAL):
        raw = evaluate("{" + ",".join(f"(int)(({pointer})[{i}])" for i in range(count)) + "}")
    parsed = parse_gdb_value(raw) if raw else None
    if count == 1 and isinstance(parsed, (int, float)):
        parsed = [parsed]
    return (raw, parsed) if isinstance(parsed, list) and len(parsed) == count else None


def _read_rows_ahead(evaluate, ahead, start: str, count: int) -> None:
    """A vector of vectors is read row by row, a size and then the elements: ask for
    all the sizes in one write and all the elements in another."""
    rows = [f"({start})[{i}]" for i in range(1, count)]
    ahead([f"({row})._M_impl._M_finish-({row})._M_impl._M_start" for row in rows])
    runs = []
    for row in rows:
        size = _eval_int(evaluate, f"({row})._M_impl._M_finish-({row})._M_impl._M_start")
        if size is not None and 0 < size <= MAX_ITEMS:
            runs.append(f"*(({row})._M_impl._M_start)@{size}")
    ahead(runs)


def _cxx_vector(evaluate, expr: str) -> list[Any] | None:
    """Read a libstdc++ or libc++ vector's live storage. No inferior call.

    A failed expression returns None. A size outside 0..MAX_ITEMS is refused
    so an uninitialized pointer difference is not treated as a container.
    """
    direct = getattr(evaluate, "direct", None)
    if direct:
        direct(expr)
    for start, finish in (
        (f"({expr})._M_impl._M_start", f"({expr})._M_impl._M_finish"),
        (f"({expr}).__begin_", f"({expr}).__end_"),
    ):
        size = _eval_int(evaluate, f"{finish}-{start}")
        if size is None or size < 0 or size > 1 << 24:  # not a constructed vector
            continue
        if size == 0:
            if evaluate(start) is None:
                continue
            return []
        if size > MAX_ITEMS and not _whole_vector(evaluate, start, size):
            continue  # a half-built or destroyed object, not a long vector
        count = _clip(size)
        run = _read_run(evaluate, start, count)
        if run is None:
            continue
        raw, parsed = run
        items: list[Any] = []
        # Strings are real elements; other text may be uninitialised memory.
        usable = raw.startswith('{"') or all(
            isinstance(p, str) and _PRINTED_SCALAR.fullmatch(p) for p in parsed
        )
        nested = True  # until the first element proves not to be a container
        ahead = getattr(evaluate, "ahead", None)
        for i, item in enumerate(parsed):
            if i == 1 and nested and ahead and isinstance(items[0], list):
                _read_rows_ahead(evaluate, ahead, start, len(parsed))
            if isinstance(item, (int, float)):
                items.append(item)
                usable = True
                continue
            # A pair or a user struct prints its own fields: probing it as a vector only fails.
            layout = not isinstance(item, dict) or any(mark in repr(item) for mark in ("_M_", "__begin_"))
            child = _cxx_vector(evaluate, f"({start})[{i}]") if nested and layout else None
            # A vector is homogeneous: do not probe the siblings of a pair or struct.
            nested = nested and (child is not None or i > 0)
            if child is not None:
                items.append(child)
                usable = True
                continue
            cell = _cxx_cell(item)
            if isinstance(cell, (list, int, float, tuple)) or (isinstance(item, dict) and isinstance(cell, str)):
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
    count = _clip(size)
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
    """Pairs and tuples stay whole. Nested vectors stay lists so they get their own objects."""
    out: list[Any] = []
    for item in items:
        if isinstance(item, tuple) and len(item) >= 2:
            # One holding what a tuple cannot (a container) is recorded as a list of its parts.
            out.append(item if _tuple_part(item) else list(item))
        elif isinstance(item, list):
            out.append(_plain_items(item))
        else:
            out.append(item)
    return out


def _closing_brace(text: str, start: int) -> int:
    """The index of the brace closing ``text[start]``, skipping quoted text."""
    depth, quote, i = 0, "", start
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = ""
        elif ch in "\"'":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if not depth:
                return i
        i += 1
    return -1


def _as_literal(text: str | None) -> str:
    """``text`` quoted so that ``parse_gdb_value`` reads it back; for no text, one that says so."""
    if text is None:
        return '"\\377"'  # not UTF-8 either
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def fold_strings(raw: str) -> str:
    """Every ``std::string`` dump in a printed value, replaced by its text.

    Without pretty printers GDB prints the object's fields, which would be
    recorded as the contents of whatever holds the string.
    """
    at = 0
    while True:
        start = raw.find("{_M_dataplus = ", at)
        if start < 0:
            return raw
        end = _closing_brace(raw, start)
        text = libstd_string(raw[start:end + 1]) if end > 0 else None
        if text is None:
            at = start + 1
            continue
        quoted = _as_literal(text if isinstance(text, str) else None)
        raw = raw[:start] + quoted + raw[end + 1:]
        at = start + len(quoted)


def _struct_text(value: Any) -> str | None:
    """A plain struct as ``{x=1, y=2}``; None when it holds library internals."""
    if value == NOT_TEXT or value == CUT_TEXT:
        return None
    if isinstance(value, dict):
        parts = []
        for name, field_value in value.items():
            text = _struct_text(field_value)
            if text is None or name.startswith(("_M_", "<")):
                return None
            parts.append(f"{name}={text}")
        return "{" + ", ".join(parts) + "}"
    text = str(value)
    return None if "_M_" in text else text


_TUPLE_HEAD = re.compile(r"<std::_Head_base<(\d+),[^<>]*(?:<[^<>]*>[^<>]*)*,\s*(?:true|false)>>\s*=\s*\{_M_head_impl\s*=\s*([^{}]*?)\}")


def _tuple_cell(item: Any) -> tuple[Any, ...] | None:
    """A libstdc++ ``std::tuple`` as its elements, read from the printed layout.

    GDB prints it as nested ``_Tuple_impl`` base classes, each holding one
    ``_Head_base<index, ...> = {_M_head_impl = value}``. Only a tuple whose every element
    is a plain scalar is decoded; any other shape is left as printed, never guessed.
    """
    text = item[0] if isinstance(item, list) and item and isinstance(item[0], str) else item
    if not isinstance(text, str) or not text.startswith("<std::_Tuple_impl<"):
        return None
    heads = _TUPLE_HEAD.findall(text)
    declared = _tmpl_args(text[: text.index(">>") + 2], "_Tuple_impl")  # <0, int, int, int>: index, then each element's type
    if not heads or not declared or len(heads) != len(declared) - 1 or len(heads) != text.count("<std::_Head_base<"):
        return None
    by_index: dict[int, Any] = {}
    for index, shown in heads:
        value = parse_gdb_value(shown.strip())
        if not isinstance(value, (int, float, str)) or int(index) in by_index:
            return None
        by_index[int(index)] = value
    if sorted(by_index) != list(range(len(by_index))):
        return None
    return tuple(by_index[i] for i in range(len(by_index)))


def _cxx_cell(item: Any) -> Any:
    """A std::pair as its two observed fields, a plain struct as its fields' text.
    Anything else is left as printed."""
    if item == NOT_TEXT or item == CUT_TEXT:
        return item
    as_tuple = _tuple_cell(item)
    if as_tuple is not None:
        return as_tuple
    if isinstance(item, dict):
        # A std::array of numbers prints as the struct holding its C array.
        held = item.get("_M_elems") if set(item) == {"_M_elems"} else None
        if isinstance(held, list) and all(isinstance(v, (int, float)) for v in held):
            return held
        # A pair prints its empty base class as a "<...>" entry beside its fields.
        if {k for k in item if not str(k).startswith("<")} == {"first", "second"}:
            return (_cxx_cell(item["first"]), _cxx_cell(item["second"]))
        text = _struct_text(item)
        return item if text is None else text
    return item


def _tmpl_args(text: str, head: str) -> list[str] | None:
    """Top-level template arguments of ``head<...>`` inside a gdb type string."""
    match = re.search(rf"\b{re.escape(head)}\s*<", text)
    if not match:
        return None
    start = match.end()
    depth = 1
    args: list[str] = []
    buf = ""
    for ch in text[start:]:
        if ch == "<":
            depth += 1
            buf += ch
        elif ch == ">":
            depth -= 1
            if depth == 0:
                if buf.strip():
                    args.append(buf.strip())
                return args
            buf += ch
        elif ch == "," and depth == 1:
            args.append(buf.strip())
            buf = ""
        else:
            buf += ch
    return None


def _cxx_deque(evaluate, expr: str) -> list[Any] | None:
    """libstdc++ deque from its block map. No inferior call.

    The live range is ``_M_start`` to ``_M_finish``. Reading the container as a
    vector takes words past that range.
    """
    start = f"({expr})._M_impl._M_start"
    finish = f"({expr})._M_impl._M_finish"
    if _ptr_int(evaluate(f"{start}._M_node")) is None:
        return None
    if _ptr_int(evaluate(f"{finish}._M_node")) is None:
        return None
    same = _ptr_int(evaluate(f"{start}._M_node")) == _ptr_int(evaluate(f"{finish}._M_node"))
    if same:
        count = _eval_int(evaluate, f"({finish}._M_cur)-({start}._M_cur)")
        if count is None or count < 0 or count > 4096:
            return None
        if count == 0:
            return []
        run = _read_run(evaluate, f"{start}._M_cur", _clip(count))
        if run is None:
            return None
        return [_cxx_cell(item) if not isinstance(item, (int, float)) else item for item in run[1]]
    nodes = _eval_int(evaluate, f"({finish}._M_node)-({start}._M_node)")
    buf = _eval_int(evaluate, f"({start}._M_last)-({start}._M_first)")
    head = _eval_int(evaluate, f"({start}._M_last)-({start}._M_cur)")
    tail = _eval_int(evaluate, f"({finish}._M_cur)-({finish}._M_first)")
    if None in (nodes, buf, head, tail) or nodes is None or nodes < 1 or buf is None or buf < 1:
        return None
    if head is None or tail is None or head < 0 or tail < 0:
        return None
    _clip(head + (nodes - 1) * buf + tail)  # flags a deque longer than the cap
    if nodes > 64:
        return None
    items: list[Any] = []

    def take(pointer: str, count: int) -> bool:
        run = _read_run(evaluate, pointer, count)
        if run is None:
            return False
        for item in run[1]:
            items.append(item if isinstance(item, (int, float)) else _cxx_cell(item))
        return True

    room = MAX_ITEMS
    if head and room:
        n = min(head, room)
        if not take(f"{start}._M_cur", n):
            return None
        room -= n
    for i in range(1, nodes):
        if room <= 0:
            break
        n = min(buf, room)
        if not take(f"({start}._M_node)[{i}]", n):
            return None
        room -= n
    if room and tail:
        n = min(tail, room)
        if not take(f"{finish}._M_first", n):
            return None
    return items


def _cxx_assoc(evaluate, name: str, type_text: str) -> tuple[str, list[Any]] | None:
    """(kind, items) for a libstdc++ map or set. The tree is walked by parent
    and child pointers. No lookup call."""
    count = _eval_int(evaluate, f"({name})._M_t._M_impl._M_node_count")
    if count is None or count < 0 or count > 4096:
        return None
    map_args = _tmpl_args(type_text, "map")
    set_args = _tmpl_args(type_text, "set") or _tmpl_args(type_text, "multiset")
    if map_args and len(map_args) >= 2:
        kind = "map"
        key = map_args[0] if "const" in map_args[0] else f"{map_args[0]} const"
        value_type = f"std::pair<{key}, {map_args[1]}{' ' if map_args[1].endswith('>') else ''}>"  # ``>>`` would parse as a shift
    elif set_args:
        # A multiset keeps repeats, which a set cannot show: it is the sorted sequence.
        kind = "multiset" if _tmpl_args(type_text, "multiset") else "set"
        value_type = set_args[0]
    else:
        return None
    if count == 0:
        return kind, []
    base = f"({name})._M_t._M_impl"
    header = _ptr_int(evaluate(f"&({base}._M_header)"))
    node = _ptr_int(evaluate(f"{base}._M_header._M_left"))
    if not header or not node:
        return None
    out: list[Any] = []
    seen: set[int] = set()
    while node and node != header and len(out) < _clip(count):
        if node in seen:
            return None
        seen.add(node)
        addr = hex(node)
        raw = evaluate(f"*({value_type}*)((std::_Rb_tree_node<{value_type} >*){addr})->_M_storage._M_storage")
        parsed = parse_gdb_value(raw) if raw else None
        if kind == "map":
            cell = _cxx_cell(parsed)
            if not isinstance(cell, tuple):
                return None
            out.append(cell)
        else:
            parsed = _cxx_cell(parsed)
            if not isinstance(parsed, (int, float, str, tuple)):
                return None
            out.append(parsed)
        right = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){addr})->_M_right"))
        if right and right != header:
            node = right
            while True:
                left = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){hex(node)})->_M_left"))
                if not left or left == header:
                    break
                node = left
            continue
        parent = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){addr})->_M_parent"))
        while parent and parent != header:
            right_of = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){hex(parent)})->_M_right"))
            if right_of != node:
                break
            node = parent
            parent = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){hex(node)})->_M_parent"))
        node = parent or 0
    return kind, out


def _cxx_list(evaluate, name: str, type_text: str) -> list[Any] | None:
    """libstdc++ list from the sentinel's circular links. No inferior call.

    The header stores the size. Each node holds the element in ``_M_storage``,
    the same aligned buffer a red-black node uses.
    """
    args = _tmpl_args(type_text, "list")
    if not args:
        return None
    value_type = args[0]
    count = _eval_int(evaluate, f"({name})._M_impl._M_node._M_size")
    if count is None or count < 0 or count > 4096:
        return None
    if count == 0:
        return []
    sentinel = _ptr_int(evaluate(f"&({name})._M_impl._M_node"))
    node = _ptr_int(evaluate(f"({name})._M_impl._M_node._M_next"))
    if not sentinel or not node:
        return None
    out: list[Any] = []
    seen: set[int] = set()
    while node and node != sentinel and len(out) < _clip(count):
        if node in seen:
            return None
        seen.add(node)
        addr = hex(node)
        raw = evaluate(f"*({value_type}*)((std::_List_node<{value_type} >*){addr})->_M_storage._M_storage")
        parsed = parse_gdb_value(raw) if raw else None
        if not isinstance(parsed, (int, float, str)):
            return None
        out.append(parsed)
        node = _ptr_int(evaluate(f"((std::__detail::_List_node_base*){addr})->_M_next")) or 0
    if len(out) != _clip(count):
        return None
    return out


def _cxx_hash(evaluate, name: str, type_text: str) -> tuple[str, list[Any]] | None:
    """(kind, items) for a libstdc++ unordered_map or unordered_set.

    Elements are the chain that starts at ``_M_before_begin``, not a walk of
    the buckets. No hash or lookup call.
    """
    map_args = _tmpl_args(type_text, "unordered_map")
    set_args = _tmpl_args(type_text, "unordered_set")
    if map_args and len(map_args) >= 2:
        kind = "map"
        key = map_args[0] if "const" in map_args[0] else f"{map_args[0]} const"
        value_type = f"std::pair<{key}, {map_args[1]}{' ' if map_args[1].endswith('>') else ''}>"  # ``>>`` would parse as a shift
    elif set_args:
        kind = "set"
        value_type = set_args[0]
    else:
        return None
    count = _eval_int(evaluate, f"({name})._M_h._M_element_count")
    if count is None or count < 0 or count > 4096:
        return None
    if count == 0:
        return kind, []
    node = _ptr_int(evaluate(f"({name})._M_h._M_before_begin._M_nxt"))
    if not node:
        return None
    out: list[Any] = []
    seen: set[int] = set()
    while node and len(out) < _clip(count):
        if node in seen:
            return None
        seen.add(node)
        addr = hex(node)
        raw = None
        for cached in ("false", "true"):  # string keys keep their hash in the node
            raw = raw or evaluate(
                f"*({value_type}*)((std::__detail::_Hash_node<{value_type}, {cached}>*){addr})->_M_storage._M_storage"
            )
        parsed = parse_gdb_value(raw) if raw else None
        if kind == "map":
            cell = _cxx_cell(parsed)
            if not isinstance(cell, tuple):
                return None
            out.append(cell)
        else:
            parsed = _cxx_cell(parsed)
            if not isinstance(parsed, (int, float, str, tuple)):
                return None
            out.append(parsed)
        node = _ptr_int(evaluate(f"((std::__detail::_Hash_node_base*){addr})->_M_nxt")) or 0
    if len(out) != _clip(count):
        return None
    return kind, out


_STD_CONTAINER = re.compile(
    r"\s*type = (?:const )?std::(?:__cxx11::)?(?:vector|deque|list|map|set|multiset|unordered_map|unordered_set|"
    r"queue|stack|priority_queue|array|tuple|optional|bitset)<")
_STRING_TYPE = re.compile(r"(?:const )?std::(?:__cxx11::)?(?:basic_)?string\b[^*]*?(?:&|&&)?\s*$")
_PLAIN_VECTOR = re.compile(r"\s*type = (?:const )?std::vector<")


_ARRAY_OR_TUPLE = re.compile(r"\s*type = (?:const )?std::(?:array|tuple|optional|bitset)<")
_HEX_IN = re.compile(r"0x[0-9a-fA-F]+")


def _std_array(evaluate, expr: str, args: list[str]) -> tuple[list[Any], str] | None:
    """A std::array is the C array it holds."""
    size = re.match(r"\s*(\d+)", args[-1])
    if not size:
        return None
    if not int(size[1]):
        return [], "array"
    raw = evaluate(f"({expr})._M_elems") or ""
    wanted = _clip(int(size[1]))  # a longer array is cut, and the recording says so
    if raw.lstrip().startswith(_STRING_LITERAL):
        run = _read_run(evaluate, f"({expr})._M_elems", wanted)
        parsed = None if run is None else run[1]
    else:
        parsed = parse_gdb_value(raw)
    if not isinstance(parsed, list):
        return None
    items = [_cxx_cell(item) for item in parsed[:wanted]]
    if len(items) != wanted:
        return None
    if args[0].strip() == "bool":
        items = [{"true": True, "false": False}.get(item, item) if isinstance(item, str) else item for item in items]
    if any(not isinstance(item, (int, float, str)) for item in items):
        return None
    return items, "array"


def _std_tuple(evaluate, expr: str, args: list[str]) -> tuple[list[Any], str] | None:
    """A libstdc++ tuple stores element ``i`` in its ``_Head_base<i, ...>`` base."""
    items: list[Any] = []
    for i, declared in enumerate(args):
        element = declared.strip()
        printed = None
        for empty_base in ("false", "true"):
            base = f"std::_Head_base<{i}, {element}, {empty_base}>"
            # The cast moves to the right base; MI answers it with the address only.
            found = _HEX_IN.search(evaluate(f"({base} &) ({expr})") or "")
            if found:
                printed = evaluate(f"(({base} *) {found[0]})->_M_head_impl")
                break
        item = _cxx_cell(parse_gdb_value(printed)) if printed else None
        if element == "bool" and printed in {"true", "false"}:
            item = printed == "true"
        if not isinstance(item, (int, float, str)):
            return None
        items.append(item)
    return items, "tuple"


def _std_optional(evaluate, expr: str, element: str) -> tuple[list[Any], str] | None:
    """A libstdc++ optional: nothing, or one value."""
    engaged = evaluate(f"({expr})._M_payload._M_engaged")
    if engaged == "false":
        return [], "optional"
    if engaged != "true":
        return None
    printed = evaluate(f"({expr})._M_payload._M_payload._M_value") or ""
    item = printed == "true" if element.strip() == "bool" else _cxx_cell(parse_gdb_value(printed))
    return ([item], "optional") if isinstance(item, (int, float, str)) else None


def _std_bitset(evaluate, expr: str, size: str) -> tuple[list[Any], str] | None:
    """The bits of a libstdc++ bitset, index 0 first."""
    found = re.match(r"\s*(\d+)", size)
    if not found:
        return None
    count = int(found[1])
    if not count:
        return [], "bitset"
    words: list[int] = []
    width = _eval_int(evaluate, f"sizeof(({expr})._M_w)")
    if width is None:
        return None
    for i in range((_clip(count) + 31) // 32):
        word = _eval_int(evaluate, f"((unsigned int *) &({expr}))[{i}]") if i * 4 < max(width, 4) else None
        if word is None:
            return None
        words.append(word)
    return [(words[i // 32] >> (i % 32)) & 1 for i in range(_clip(count))], "bitset"


def _cxx_container(evaluate, name: str, type_text: str = "") -> tuple[list[Any], str] | None:
    """(items, storage) for a vector, deque, map, set, or an adapter's vector.

    ``adapter`` means the elements came from the wrapped container (``.c``).
    The caller decides queue, stack or priority_queue from the real type.
    """
    if _ARRAY_OR_TUPLE.match(type_text):
        args = _tmpl_args(type_text, "array")
        if args:
            return _std_array(evaluate, name, args)
        args = _tmpl_args(type_text, "optional")
        if args:
            return _std_optional(evaluate, name, args[0])
        args = _tmpl_args(type_text, "bitset")
        if args:
            return _std_bitset(evaluate, name, args[0])
        return _std_tuple(evaluate, name, _tmpl_args(type_text, "tuple") or [])
    if type_text.strip().rstrip("& ").endswith("]"):
        return None  # an array of containers is not one: ``list<int> [3]``
    if _PLAIN_VECTOR.match(type_text):
        # The debugger already named the layout; skip probing the others.
        seq = _cxx_vector(evaluate, name)
        return (seq, "vector") if seq is not None else None
    assoc = _cxx_assoc(evaluate, name, type_text)
    if assoc is not None:
        return assoc[1], assoc[0]
    hashed = _cxx_hash(evaluate, name, type_text)
    if hashed is not None:
        return hashed[1], hashed[0]
    if _tmpl_args(type_text, "unordered_map") or _tmpl_args(type_text, "unordered_set"):
        return None
    listed = _cxx_list(evaluate, name, type_text)
    if listed is not None:
        return listed, "list"
    if _tmpl_args(type_text, "list"):
        return None
    is_deque = _ptr_int(evaluate(f"({name})._M_impl._M_start._M_node")) is not None
    deq = _cxx_deque(evaluate, name) if is_deque else None
    if is_deque:
        return (deq, "deque") if deq is not None else None
    seq = _cxx_vector(evaluate, name)
    if seq is not None:
        return seq, "vector"
    for inner in (f"({name}).c", f"({name}).__c_"):
        if _ptr_int(evaluate(f"({inner})._M_impl._M_start._M_node")) is not None:  # a queue or stack
            seq = _cxx_deque(evaluate, inner)
            return (seq, "adapter") if seq is not None else None
        seq = _cxx_vector(evaluate, inner)
        if seq is not None:
            return seq, "adapter"
    return None


def _calls_refused(records: list[dict[str, Any]]) -> bool:
    """Whether the answer to ``-gdb-show may-call-functions`` says the setting is off."""
    for rec in records:
        if rec.get("kind") == "^" and rec.get("cls") == "done":
            return str((rec.get("results") or {}).get("value") or "").strip().lower() == "off"
    return False


# ``std::vector<int, std::allocator<int> >``: the commas of a library type's arguments are not the comma operator.
_TEMPLATE_ARGS = re.compile(r"(::[A-Za-z_]\w*)<[^<>()=+\-]*>")
_SIDE_EFFECT = re.compile(r"\+\+|--|(?<![=!<>])=(?!=)|\b(?!sizeof\b)[A-Za-z_]\w*\s*\(|,")


# What the debugger would store into the program: ``++``, ``--``, ``=`` and the
# compound assignments (but not ``==``, ``!=``, ``<=``, ``>=``).
_STORES = re.compile(r"\+\+|--|<<=|>>=|(?<![=!<>])=(?!=)")
# GDB convenience functions (``$_shell(...)``, ``$_strlen(...)``) run in the debugger, not in a read of memory.
_CONVENIENCE_CALL = re.compile(r"\$\w*\s*\(")


def stores_into_program(expr: str) -> bool:
    """Whether evaluating ``expr`` in the debugger would change the program's memory.

    Function calls are refused by ``may-call-functions off``; this is the other half:
    ``-data-evaluate-expression "i++"`` or ``"$x = 1"`` runs in the debugger itself.
    """
    return bool(_STORES.search(expr) or _CONVENIENCE_CALL.search(expr))


def reads_only(expr: str) -> bool:
    """Whether ``expr`` can only read: no increment, assignment, call or comma operator.

    Text taken from the program's own source goes to the debugger, which would run it
    inside the program, and again at every later stop.
    """
    while (plain := _TEMPLATE_ARGS.sub(r"\1", expr)) != expr:  # innermost arguments first
        expr = plain
    return not _SIDE_EFFECT.search(expr)


def _eval_int(evaluate, expr: str) -> int | None:
    if not reads_only(expr):
        return None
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


# Element types whose memory can be read back exactly, as the C type of that width.
_RUST_ELEMENTS = {
    "i16": "short", "u16": "unsigned short", "i32": "int", "u32": "unsigned int",
    "i64": "long long", "u64": "unsigned long long", "isize": "long long", "usize": "unsigned long long",
    "f32": "float", "f64": "double",
}


def _rust_element(type_text: str) -> str | None:
    found = re.fullmatch(
        r"(?:type = )?(?:&(?:mut )?)?(?:alloc::vec::Vec<(\w+),.*>|\[(\w+)(?:; \d+)?\])", type_text.strip(),
    )
    return _RUST_ELEMENTS.get(found[1] or found[2]) if found else None


def _rust_vec_items(sess: GdbSession, evaluate, name: str, type_text: str) -> list[Any] | None:
    length = _eval_int(evaluate, f"{name}.len")
    if length is None or length < 0:
        return None
    element = _rust_element(type_text)
    if element is None:
        return None
    if length == 0:
        return []
    count = _clip(int(length))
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
            dumped = evaluate(f"*({element} *){ptr}@{count}")
        finally:
            sess.cli("set language auto")
        if not dumped:
            continue
        parsed = parse_gdb_value(dumped)
        if isinstance(parsed, list) and len(parsed) == count:
            return parsed
    return None


def _rust_slice_items(sess: GdbSession, evaluate, name: str, type_text: str) -> list[Any] | None:
    length = _eval_int(evaluate, f"{name}.length") or _eval_int(evaluate, f"{name}.len")
    if length is None or length < 0:
        return None
    element = _rust_element(type_text)
    if element is None:
        return None
    if length == 0:
        return []
    count = _clip(int(length))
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
        raw = evaluate(f"*({element} *){ptr}@{count}")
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


def _redirect_path(path: Path) -> str:
    """``path`` as written after ``<`` or ``>``."""
    text = str(path.resolve()).replace("\\", "/").replace('"', "")
    if "\n" in text or "\r" in text:  # the debugger would read what follows as another command
        raise ValueError("a path with a line break cannot be given to the debugger")
    return '"' + re.sub(r"([$`])", r"\\\1", text) + '"'


class _OutputRelay:
    """Pass what the program writes to its stdout file on to ours, byte for byte, as it grows."""

    def __init__(self, session: GdbSession) -> None:
        handle, name = tempfile.mkstemp(prefix="algoverse-stdout-", suffix=".txt")
        os.close(handle)
        self.path = Path(name)
        self._session = session
        self._done = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _run(self) -> None:
        with self.path.open("rb") as written:
            while True:
                last = self._done.is_set()  # asked before the read, so nothing is left behind
                chunk = written.read(65536)
                if chunk:
                    self._session._write_program_bytes(chunk)
                elif last:
                    return
                else:
                    self._done.wait(0.02)

    def close(self) -> None:
        self._done.set()
        self._thread.join(timeout=30)
        try:
            self.path.unlink()
        except OSError:
            pass


def _run_arguments(argv: list[str]) -> str:
    """``argv`` as typed after ``run`` next to a redirection, each followed by a space.

    POSIX GDB hands the line to ``/bin/sh``. Windows GDB splits it itself: it
    keeps quoted text as it is, needs trailing backslashes outside the quotes,
    and has no dependable way to write a double quote, so that one is refused.
    """
    words = []
    for argument in argv:
        _mi_quote(argument)  # no line breaks
        if os.name != "nt":
            words.append(shlex.quote(argument))
            continue
        if '"' in argument:
            raise ValueError(
                f"GDB on Windows cannot pass the argument {argument!r} to a program whose input "
                "or output is redirected; type the input at a terminal or remove the double quote"
            )
        core = argument.rstrip("\\")
        words.append(f'"{core}"' + argument[len(core):])
    return "".join(word + " " for word in words)


def _mi_quote(s: str) -> str:
    if "\n" in s or "\r" in s:  # the debugger would read what follows as another command
        raise ValueError("a path or argument with a line break cannot be given to the debugger")
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
