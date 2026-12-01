"""C# IR v1 adapter: compile with the .NET SDK, then trace under netcoredbg (MI)."""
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

_CS_ERROR = re.compile(
    r"^(?P<file>.+)\((?P<line>\d+),(?P<col>\d+)\):\s+error\s+(?P<code>CS\d+):\s+(?P<msg>.+)$"
)


def _dotnet_roots() -> list[Path]:
    roots: list[Path] = []
    td = toolchain_dir()
    if td is not None:
        roots.append(td / "dotnet")
        roots.append(td / "bin")
        roots.append(td)
    return roots


def find_dotnet() -> str | None:
    return which("dotnet", env_var="ALGOVERSE_DOTNET", extra=_dotnet_roots())


def find_netcoredbg() -> str | None:
    extra: list[Path] = []
    td = toolchain_dir()
    if td is not None:
        extra.extend(
            [
                td / "netcoredbg" / "netcoredbg",
                td / "netcoredbg",
                td / "bin",
                td,
            ]
        )
    return which("netcoredbg", env_var="ALGOVERSE_NETCOREDBG", extra=extra)


def dotnet_env() -> dict[str, str]:
    env = os.environ.copy()
    env["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1"
    env["DOTNET_NOLOGO"] = "1"
    env["DOTNET_SKIP_FIRST_TIME_EXPERIENCE"] = "1"
    dotnet = find_dotnet()
    if dotnet:
        home = str(Path(dotnet).resolve().parent)
        env["DOTNET_ROOT"] = home
        env["PATH"] = home + os.pathsep + env.get("PATH", "")
    return env


def _stderr(msg: str) -> None:
    try:
        sys.stderr.write(f"algoverse: {msg}\n")
    except Exception:  # noqa: BLE001
        pass


def _runtime_banner(dotnet: str) -> str:
    try:
        proc = subprocess.run(
            [dotnet, "--version"], check=False, capture_output=True, text=True, timeout=8, env=dotnet_env()
        )
        ver = (proc.stdout or proc.stderr or "").strip().splitlines()
        sdk = f"dotnet {ver[0].strip()}" if ver else "dotnet"
    except (OSError, subprocess.TimeoutExpired):
        sdk = "dotnet"
    ncb = find_netcoredbg() or "netcoredbg"
    ncb_ver = "netcoredbg"
    if ncb:
        try:
            proc = subprocess.run([ncb, "--version"], check=False, capture_output=True, text=True, timeout=5)
            blob = (proc.stdout or proc.stderr or "").strip()
            first = next((ln.strip() for ln in blob.splitlines() if ln.strip()), ncb)
            ncb_ver = first
        except (OSError, subprocess.TimeoutExpired):
            ncb_ver = ncb
    return f"{sdk}; {ncb_ver}"


def parse_compile_errors(script: Path, blob: str) -> list[str]:
    matches: list[re.Match[str]] = []
    for line in blob.splitlines():
        m = _CS_ERROR.match(line.strip())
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
    filename = Path(m.group("file"))
    if not filename.is_file():
        cand = script.parent / filename.name
        filename = cand if cand.is_file() else script
    lineno = int(m.group("line"))
    col = int(m.group("col"))
    msg = f"{m.group('code')}: {m.group('msg').strip()}"
    src = None
    try:
        rows = Path(filename).read_text(encoding="utf-8", errors="replace").splitlines()
        if 1 <= lineno <= len(rows):
            src = rows[lineno - 1]
    except OSError:
        src = None
    out = [f"ERROR compile error: {msg}", *format_location(str(filename), lineno, src, col)]
    out.append("  confirmed (observed): compile error; the file was not executed")
    return out


def compile_csharp(dotnet: str, script: Path, out_dir: Path) -> tuple[Path | None, list[str]]:
    out_dir.mkdir(parents=True, exist_ok=True)
    cwd = Path(tempfile.mkdtemp(prefix="algoverse-csbuild-"))
    cmd = [dotnet, "build", str(script.resolve()), "-c", "Debug", "-o", str(out_dir)]
    proc = subprocess.run(cmd, check=False, capture_output=True, text=True, cwd=str(cwd), env=dotnet_env())
    shutil.rmtree(cwd, ignore_errors=True)
    exe = out_dir / (script.stem + (".exe" if os.name == "nt" else ""))
    if proc.returncode == 0 and exe.is_file():
        return exe, []
    blob = (proc.stderr or "") + (proc.stdout or "")
    blob = blob.strip() or "compile failed"
    return None, parse_compile_errors(script, blob)


def run_csharp(
    script: Path,
    argv: list[str],
    *,
    save: str | None,
    open_browser: bool,
) -> int:
    dotnet = find_dotnet()
    if not dotnet:
        _stderr("ERROR toolchain missing: dotnet is not on PATH")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    ncb = find_netcoredbg()
    if not ncb:
        _stderr("ERROR toolchain missing: netcoredbg is not on PATH (required to trace C#)")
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
    work = Path(tempfile.mkdtemp(prefix="algoverse-cs-"))
    try:
        exe, errors = compile_csharp(dotnet, script, work)
        if exe is None:
            for line in errors:
                _stderr(line)
            return 1
        from .netcoredbg import trace_csharp

        rc = trace_csharp(
            netcoredbg=ncb,
            binary=exe,
            source=script,
            argv=argv,
            out=out,
            runtime=_runtime_banner(dotnet),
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
