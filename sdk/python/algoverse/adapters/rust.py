"""Rust IR v1 adapter: compile with rustc, then trace under GDB/MI."""
from __future__ import annotations

import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from algoverse.diagnostics import format_location

from .tools import pe_is_64bit, toolchain_dirs, which, which_all

# Fixed crate name so GDB can break on avprog::main rather than the C ABI main
# that rustc emits as a runtime trampoline.
CRATE = "avprog"
EDITION = "2021"

_ERROR = re.compile(r"^error(?:\[E\d+\])?: (?P<msg>.+)$")
_LOC = re.compile(r"^ --> (?P<file>.+):(?P<line>\d+):(?P<col>\d+)")


def find_rustc() -> str | None:
    extra: list[Path] = []
    return which("rustc", env_var="ALGOVERSE_RUSTC", extra=extra)



def find_gdb() -> str | None:
    """Prefer a 64-bit gdb on Windows: a 32-bit MinGW gdb (7.x) cannot load rustc's
    x86_64-pc-windows-gnu PE files. Any gdb on PATH, in a toolchain directory
    (``w64devkit/bin``, ``bin``) or in a standard MSYS2/MinGW location qualifies."""
    hits = which_all("gdb", env_var="ALGOVERSE_GDB")
    if not hits:
        return None
    if os.name == "nt":
        for path, _how in hits:
            if pe_is_64bit(path):
                return path
    return hits[0][0]


def rust_home_env() -> dict[str, str]:
    """Point rustup proxies at a user-level install under ALGOVERSE_TOOLCHAIN_DIR."""
    env: dict[str, str] = {}
    for td in toolchain_dirs():
        cargo = td / "cargo"
        rustup = td / "rustup"
        if cargo.is_dir() and "CARGO_HOME" not in os.environ:
            env["CARGO_HOME"] = str(cargo)
        if rustup.is_dir() and "RUSTUP_HOME" not in os.environ:
            env["RUSTUP_HOME"] = str(rustup)
        if env:
            break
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


def _host_triple(rustc: str) -> str:
    try:
        # The first call on a cold machine can take far longer than later ones.
        proc = subprocess.run([rustc, "-vV"], check=False, capture_output=True, text=True, timeout=60, env=_merge_env())
    except (OSError, subprocess.TimeoutExpired):
        return ""
    for line in (proc.stdout or "").splitlines():
        if line.startswith("host:"):
            return line.split(":", 1)[1].strip()
    return ""


def compile_rust(rustc: str, script: Path, out_dir: Path, *, target: str | None = None) -> tuple[Path | None, list[str]]:
    from .compile_cache import cached_compile, lone_source

    exe = out_dir / (script.stem + (".exe" if os.name == "nt" else ""))
    errors: list[str] = []

    def build(dest: Path) -> bool:
        cmd = [
            rustc, "-g", "-C", "opt-level=0", "-C", "debuginfo=2",
            "--edition", EDITION, "--crate-name", CRATE, "-o", str(dest), script.name,
        ]
        if target:
            cmd[1:1] = ["--target", target]
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True, cwd=str(script.resolve().parent), env=_merge_env())
        if proc.returncode == 0 and dest.is_file():
            return True
        blob = (proc.stderr or proc.stdout or "").strip() or "compile failed"
        errors.extend(parse_compile_errors(script, blob))
        return False

    try:
        source = script.read_bytes()
    except OSError:
        source = b""
    fresh = bool(target) or not lone_source(script, ".rs") or b"include!(" in source
    if fresh:
        ok = build(exe)
    else:
        ok, _hit = cached_compile(rustc, script, exe, std=EDITION, flags=("-g", "opt-level=0", "debuginfo=2"), build=build)
    if ok and exe.is_file():
        return exe, []
    return None, errors or ["ERROR compile error: compile failed"]


def run_rust(
    script: Path,
    argv: list[str],
    *,
    save: str | None,
    open_browser: bool,
    stdin_path: Path | None = None,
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
        # rustc's default Windows target is MSVC. GNU gdb cannot start that PE.
        # Prefer the matching gnu target when its standard library is installed,
        # and do not execute the program while choosing.
        exe, errors = None, list[str]()
        host = _host_triple(rustc)
        if sys.platform == "win32" and (not host or host.endswith("-msvc")):
            # An unknown host is treated as MSVC: GDB reads nothing from what
            # that target builds, and a missing GNU target falls back below.
            arm = host.startswith("aarch64") or platform.machine().lower() in {"arm64", "aarch64"}
            gnu = "aarch64-pc-windows-gnu" if arm else "x86_64-pc-windows-gnu"
            exe, errors = compile_rust(rustc, script, work, target=gnu)
        if exe is None:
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
            stdin_path=stdin_path,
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
