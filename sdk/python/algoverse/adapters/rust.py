"""Rust IR v1 adapter: compile with rustc, then trace under GDB/MI."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from algoverse.diagnostics import format_location

from .tools import toolchain_dir, which

# Fixed crate name so GDB can break on avprog::main rather than the C ABI main
# that rustc emits as a runtime trampoline.
CRATE = "avprog"
EDITION = "2021"

_ERROR = re.compile(r"^error(?:\[E\d+\])?: (?P<msg>.+)$")
_LOC = re.compile(r"^ --> (?P<file>.+):(?P<line>\d+):(?P<col>\d+)")


def find_rustc() -> str | None:
    extra: list[Path] = []
    td = toolchain_dir()
    if td is not None:
        extra.extend(
            [
                td / "cargo" / "bin",
                td / "bin",
                td,
            ]
        )
    # rustup user-level defaults, if the user installed there themselves
    home = Path.home()
    extra.extend([home / ".cargo" / "bin"])
    return which("rustc", env_var="ALGOVERSE_RUSTC", extra=extra)



def find_gdb() -> str | None:
    """Prefer a user-level 64-bit gdb over a 32-bit MinGW gdb on PATH.

    Official laptop MinGW gdb 7.6.1 is a 32-bit binary and cannot load
    rustc's x86_64-pc-windows-gnu PE files. A portable 64-bit gdb may be
    installed under ALGOVERSE_TOOLCHAIN_DIR (bin/ or w64devkit/bin/).
    C and C++ keep using the PATH gdb via algoverse.adapters.c.find_gdb.
    """
    pinned = os.environ.get("ALGOVERSE_GDB")
    if pinned and Path(pinned).is_file():
        return pinned
    td = toolchain_dir()
    names = ("gdb.exe", "gdb") if os.name == "nt" else ("gdb", "gdb.exe")
    roots: list[Path] = []
    if td is not None:
        roots.extend([td / "bin", td / "w64devkit" / "bin", td])
    for root in roots:
        for name in names:
            cand = root / name
            if cand.is_file():
                return str(cand)
    return which("gdb", env_var=None)


def rust_home_env() -> dict[str, str]:
    """Point rustup proxies at a user-level install under ALGOVERSE_TOOLCHAIN_DIR."""
    env: dict[str, str] = {}
    td = toolchain_dir()
    if td is None:
        return env
    cargo = td / "cargo"
    rustup = td / "rustup"
    if cargo.is_dir():
        env["CARGO_HOME"] = str(cargo)
    if rustup.is_dir():
        env["RUSTUP_HOME"] = str(rustup)
    return env


def _merge_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    env = os.environ.copy()
    env.update(rust_home_env())
    if extra:
        env.update(extra)
    return env


def _stderr(msg: str) -> None:
    try:
        sys.stderr.write(f"algoverse: {msg}\n")
    except Exception:  # noqa: BLE001
        pass


def _runtime_banner(rustc: str) -> str:
    try:
        proc = subprocess.run([rustc, "--version"], check=False, capture_output=True, text=True, timeout=3, env=_merge_env())
        line = (proc.stdout or proc.stderr or "").strip().splitlines()
        rust = line[0].strip() if line else rustc
    except (OSError, subprocess.TimeoutExpired):
        rust = rustc
    gdb = find_gdb()
    gdb_ver = "gdb"
    if gdb:
        try:
            proc = subprocess.run([gdb, "--version"], check=False, capture_output=True, text=True, timeout=3)
            line = (proc.stdout or proc.stderr or "").strip().splitlines()
            gdb_ver = line[0].strip() if line else gdb
        except (OSError, subprocess.TimeoutExpired):
            gdb_ver = gdb
    return f"{rust}; {gdb_ver}"


def parse_compile_errors(script: Path, blob: str) -> list[str]:
    lines = blob.splitlines()
    msg = None
    loc = None
    for i, line in enumerate(lines):
        m = _ERROR.match(line.strip())
        if m and msg is None:
            msg = m.group("msg").strip()
            if i + 1 < len(lines):
                loc = _LOC.match(lines[i + 1])
            break
    if msg is None:
        # fall back to the first --> location even without a leading error line
        for line in lines:
            loc = _LOC.match(line)
            if loc:
                break
        msg = (blob.strip() or "compile error").splitlines()[0][:300]
    filename = script
    lineno = None
    col = None
    if loc:
        filename = Path(loc.group("file"))
        if not filename.is_file():
            # rustc may print a basename or a path relative to cwd
            cand = script.parent / loc.group("file")
            if cand.is_file():
                filename = cand
            else:
                filename = script
        lineno = int(loc.group("line"))
        col = int(loc.group("col"))
    src = None
    try:
        rows = Path(filename).read_text(encoding="utf-8", errors="replace").splitlines()
        if lineno and 1 <= lineno <= len(rows):
            src = rows[lineno - 1]
        elif not lineno:
            src = rows[0] if rows else None
    except OSError:
        src = None
    out = [f"ERROR compile error: {msg}", *format_location(str(filename), lineno, src, col)]
    out.append("  confirmed (observed): compile error; the file was not executed")
    return out


def compile_rust(rustc: str, script: Path, out_dir: Path) -> tuple[Path | None, list[str]]:
    exe = out_dir / (script.stem + (".exe" if os.name == "nt" else ""))
    cmd = [
        rustc,
        "-g",
        "-C",
        "opt-level=0",
        "-C",
        "debuginfo=2",
        "--edition",
        EDITION,
        "--crate-name",
        CRATE,
        "-o",
        str(exe),
        script.name,
    ]
    proc = subprocess.run(cmd, check=False, capture_output=True, text=True, cwd=str(script.resolve().parent), env=_merge_env())
    if proc.returncode == 0 and exe.is_file():
        return exe, []
    blob = (proc.stderr or proc.stdout or "").strip() or "compile failed"
    return None, parse_compile_errors(script, blob)


def run_rust(
    script: Path,
    argv: list[str],
    *,
    save: str | None,
    open_browser: bool,
) -> int:
    rustc = find_rustc()
    if not rustc:
        _stderr("ERROR toolchain missing: rustc is not on PATH")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    gdb = find_gdb()
    if not gdb:
        _stderr("ERROR toolchain missing: gdb is not on PATH (required to trace Rust)")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    tmp = None
    if save:
        out = Path(save)
    else:
        fd, name = tempfile.mkstemp(prefix="algoverse-", suffix=".avtrace")
        os.close(fd)
        tmp = Path(name)
        out = tmp
    work = Path(tempfile.mkdtemp(prefix="algoverse-rs-"))
    try:
        exe, errors = compile_rust(rustc, script, work)
        if exe is None:
            for line in errors:
                _stderr(line)
            return 1
        from .gdbmi import trace_native

        env_extra = {"RUST_BACKTRACE": "0", "RUST_LIB_BACKTRACE": "0"}
        rc = trace_native(
            gdb=gdb,
            binary=exe,
            source=script,
            argv=argv,
            out=out,
            lang="rust",
            adapter="algoverse-rust",
            runtime=_runtime_banner(rustc),
            catch_exceptions=True,
            std=f"edition{EDITION}",
            entry=f"{CRATE}::main",
            exception_kind="rust",
            env=env_extra,
        )
        if open_browser and out.is_file():
            try:
                from algoverse.cli import cmd_open
                cmd_open(str(out), out=None, open_browser=True, theme="dark")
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
