"""C IR v1 adapter: compile with gcc/clang, then trace under GDB/MI."""
from __future__ import annotations

import gzip
import json
import os
import re
import shutil
import subprocess
import tempfile
from collections import deque
from pathlib import Path

from algoverse.diagnostics import format_location

from .cxx_relayout import Written, planned
from .tools import compatible_compiler, compiler_std, pe_is_64bit, which_all
from algoverse.notice import notice as _stderr

# Laptop MinGW is GCC 6.3: C11 is supported, C17 is not.
C_STD = "c11"
_GCC_ERROR = re.compile(
    r"^(?P<file>.+):(?P<line>\d+)(?::(?P<col>\d+))?:\s*(?:fatal )?error:\s*(?P<msg>.+)$"
)


def find_cc() -> str | None:
    return compatible_compiler(("gcc", "cc", "clang"), lang="c", env_var="ALGOVERSE_CC")


def find_gdb(prefer_64bit: bool | None = None) -> str | None:
    """gdb whose bitness matches the compiler's (a 32-bit gdb cannot load a 64-bit PE and vice versa)."""
    hits = which_all("gdb", env_var="ALGOVERSE_GDB")
    if not hits:
        return None
    if prefer_64bit is None:
        cc = find_cc()
        prefer_64bit = pe_is_64bit(cc) if cc and os.name == "nt" else None
    if prefer_64bit is not None:
        for path, _how in hits:
            if pe_is_64bit(path) is prefer_64bit:
                return path
    return hits[0][0]


def _runtime_banner(cc: str) -> str:
    try:
        proc = subprocess.run([cc, "--version"], check=False, capture_output=True, text=True, timeout=3)
        line = (proc.stdout or proc.stderr or "").strip().splitlines()
        gcc = line[0].strip() if line else cc
    except (OSError, subprocess.TimeoutExpired):
        gcc = cc
    gdb = find_gdb()
    gdb_ver = "gdb"
    if gdb:
        try:
            proc = subprocess.run([gdb, "--version"], check=False, capture_output=True, text=True, timeout=3)
            line = (proc.stdout or proc.stderr or "").strip().splitlines()
            gdb_ver = line[0].strip() if line else gdb
        except (OSError, subprocess.TimeoutExpired):
            gdb_ver = gdb
    return f"{gcc}; {gdb_ver}"


def parse_compile_errors(script: Path, blob: str) -> list[str]:
    if re.search(r"undefined reference to .{0,2}(?:WinMain|main)\b|symbol\(s\) not found.*_main|Undefined symbols.*_main", blob, re.S):
        return [
            "ERROR compile error: no main function was found; add a main that calls your methods with the inputs you want to see",
            *format_location(str(script), None, None, None),
            "  confirmed (observed): compile error; the file was not executed",
        ]
    lines = blob.splitlines()
    matches: list[re.Match[str]] = []
    for line in lines:
        m = _GCC_ERROR.match(line.strip())
        if m:
            matches.append(m)
    if not matches:
        msg = blob.strip() or "compile error"
        src = None
        try:
            src = script.read_text(encoding="utf-8", errors="replace").splitlines()[0]
        except OSError:
            src = None
        out = [f"ERROR compile error: {msg.splitlines()[0][:300]}", *format_location(str(script), None, src, None)]
        out.append("  confirmed (observed): compile error; the file was not executed")
        return out
    m = matches[0]
    filename = m.group("file") or str(script)
    lineno = int(m.group("line"))
    col = int(m.group("col")) if m.group("col") else None
    msg = m.group("msg").strip()
    src = None
    try:
        rows = Path(filename).read_text(encoding="utf-8", errors="replace").splitlines()
        if 1 <= lineno <= len(rows):
            src = rows[lineno - 1]
    except OSError:
        src = None
    out = [f"ERROR compile error: {msg}", *format_location(filename, lineno, src, col)]
    out.append("  confirmed (observed): compile error; the file was not executed")
    return out


def compile_c(
    cc: str, script: Path, out_dir: Path, *, std: str = C_STD, cached: bool = True
) -> tuple[Path | None, list[str], bool]:
    """Compile ``script``. The third value is True when a cached binary was reused."""
    from .compile_cache import cached_compile

    exe = out_dir / (script.stem + (".exe" if os.name == "nt" else ""))
    errors: list[str] = []

    # On Windows, put the runtime libraries inside the program: it then cannot load another
    # toolchain's DLLs from PATH, and the debugger sees how an exception ends.
    flags = ("-g", "-O0", "-static") if os.name == "nt" and "clang" not in Path(cc).name else ("-g", "-O0")

    def build(dest: Path) -> bool:
        # A name starting ``-`` or ``@`` would be read as an option, or as a file of them.
        operand = str(script.resolve()) if str(script).startswith(("-", "@")) else str(script)
        cmd = [cc, *flags, f"-std={std}", "-o", str(dest), operand]
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
        if proc.returncode != 0 and "-static" in flags:  # a toolchain without static libraries
            cmd.remove("-static")
            proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
        if proc.returncode == 0 and dest.is_file():
            return True
        blob = (proc.stderr or proc.stdout or "").strip() or "compile failed"
        errors.extend(parse_compile_errors(script, blob))
        return False

    if cached:
        ok, hit = cached_compile(cc, script, exe, std=std, flags=flags, build=build)
    else:
        ok, hit = build(exe), False
    if ok and exe.is_file():
        return exe, [], hit
    return None, errors or ["ERROR compile error: compile failed"], False


def _statement_by_statement(cc: str, script: Path, work: Path, std: str) -> tuple[Path, Path, Written] | None:
    """``script`` with its packed lines split, compiled, and the way back to the user's lines.
    None when no line needs it, or the copy does not compile: the file is then traced as written."""
    plan = planned(script.read_bytes().decode("latin-1"))  # every byte survives, whatever the encoding
    if plan is None:
        return None
    text, lines = plan
    copy = work / "split" / script.name
    copy.parent.mkdir()
    copy.write_bytes(text.encode("latin-1"))
    exe, _, _ = compile_c(cc, copy, copy.parent, std=std, cached=False)  # a new path each run: never a hit
    if exe is None:
        return None
    return copy, exe, Written(str(script.resolve()), script.read_text(encoding="utf-8", errors="replace"), lines)


def _how_it_ended(out: Path, rc: int) -> str:
    """One line on the run, from what the recording's last event says. Never "completed" on a guess."""
    try:
        gz = out.suffix == ".gz"
        with (gzip.open if gz else open)(out, "rb") as fh:
            if not gz:
                fh.seek(max(0, out.stat().st_size - 65536))
            outcome = json.loads(deque(fh, 1)[0])["outcome"]
    except (OSError, EOFError, ValueError, KeyError, IndexError, TypeError):
        outcome = None
    if outcome == "return":
        return "Execution completed." if not rc else f"Program exited with status {rc}."
    if outcome == "exception":
        return f"Program failed (exit status {rc})."
    if outcome == "timeout":
        return "Program stopped by the run timeout."
    return "Run ended; the recording does not cover all of it."


def run_c(
    script: Path,
    argv: list[str],
    *,
    save: str | None,
    open_browser: bool,
    lang: str = "c",
    adapter: str = "algoverse-c",
    std: str = C_STD,
    compiler: str | None = None,
    catch_exceptions: bool = False,
    stdin_path: Path | None = None,
) -> int:
    cc = compiler or find_cc()
    if not cc:
        _stderr("ERROR toolchain missing: no C/C++ compiler found (looked at PATH, ALGOVERSE_CC, ~/.algoverse config, toolchain dirs and standard install locations)")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    gdb = find_gdb()
    if not gdb:
        _stderr("ERROR toolchain missing: gdb was not found (required to trace C/C++). Run `algoverse doctor` for the places searched")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    if std in (C_STD, "c++14"):
        std = compiler_std(cc, lang)  # modern compilers get the newest standard they accept
    tmp = None
    if save:
        out = Path(save)
    else:
        fd, name = tempfile.mkstemp(prefix="algoverse-", suffix=".avtrace")
        os.close(fd)
        tmp = Path(name)
        out = tmp
    work = Path(tempfile.mkdtemp(prefix="algoverse-cc-"))
    label = "C++" if lang == "cpp" else "C"
    quiet = os.environ.get("ALGOVERSE_QUIET") == "1"

    def status(msg: str) -> None:
        if not quiet:
            _stderr(msg)

    try:
        status(f"Compiling {label}...")
        exe, errors, hit = compile_c(cc, script, work, std=std)
        if hit:
            status(f"Reused compiled {label} binary")
        if exe is None:
            for line in errors:
                _stderr(line)
            return 1
        from .gdbmi import trace_native

        from . import stdin_is_console

        source, user_file = script, None
        if split := _statement_by_statement(cc, script, work, std):
            source, exe, user_file = split

        interactive = stdin_path is None and stdin_is_console()
        status("Running — enter program input" if interactive else "Running...")
        try:
            rc = trace_native(
                gdb=gdb,
                binary=exe,
                source=source,
                user_file=user_file,
                argv=argv,
                out=out,
                lang=lang,
                adapter=adapter,
                runtime=_runtime_banner(cc),
                catch_exceptions=catch_exceptions,
                std=std,
                stdin_path=stdin_path,
            )
        except OSError as err:
            if not save or not err.filename or Path(err.filename) != out:
                raise
            _stderr(f"ERROR could not save trace: {err}")
            return 1
        status(_how_it_ended(out, int(rc)))
        if open_browser and out.is_file():
            status("Opening Studio...")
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
