"""C# IR v1 adapter: compile with the .NET SDK, then trace under netcoredbg (MI)."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from algoverse.diagnostics import format_location

from .tools import first_working, which

_CS_ERROR = re.compile(
    r"^(?P<file>.+)\((?P<line>\d+),(?P<col>\d+)\):\s+error\s+(?P<code>CS\d+):\s+(?P<msg>.+)$"
)


def find_dotnet() -> str | None:
    return first_working("dotnet", ("--version",), env_var="ALGOVERSE_DOTNET") or which("dotnet", env_var="ALGOVERSE_DOTNET")


def find_netcoredbg() -> str | None:
    return which("netcoredbg", env_var="ALGOVERSE_NETCOREDBG")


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


def _xml(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def compile_csharp_with_stdin(
    dotnet: str, script: Path, out_dir: Path, stdin_path: Path
) -> tuple[Path | None, list[str]]:
    """Compile the user's file plus a module initializer that feeds Console.In.

    A file-based `dotnet build file.cs` app does not load DOTNET_STARTUP_HOOKS, and
    netcoredbg has no stdin redirect that returns. The initializer is a separate
    generated file; the user's source is not rewritten.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    proj_dir = Path(tempfile.mkdtemp(prefix="algoverse-csproj-"))
    literal = str(stdin_path.resolve()).replace('"', '""')
    (proj_dir / "AlgoverseStdin.cs").write_text(
        "using System.IO;\n"
        "using System.Runtime.CompilerServices;\n"
        "static class AlgoverseStdin\n"
        "{\n"
        "    [ModuleInitializer]\n"
        "    public static void Initialize()\n"
        "    {\n"
        f'        Console.SetIn(new StreamReader(File.OpenRead(@"{literal}")));\n'
        "    }\n"
        "}\n",
        encoding="utf-8",
    )
    (proj_dir / "app.csproj").write_text(
        '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>'
        "<OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework>"
        "<ImplicitUsings>enable</ImplicitUsings><Nullable>disable</Nullable>"
        "<EnableDefaultCompileItems>false</EnableDefaultCompileItems>"
        f"<AssemblyName>{_xml(script.stem)}</AssemblyName>"
        "</PropertyGroup><ItemGroup>"
        f'<Compile Include="{_xml(str(script.resolve()))}" />'
        '<Compile Include="AlgoverseStdin.cs" />'
        "</ItemGroup></Project>",
        encoding="utf-8",
    )
    proc = subprocess.run(
        [dotnet, "build", str(proj_dir / "app.csproj"), "-c", "Debug", "-o", str(out_dir)],
        check=False, capture_output=True, text=True, env=dotnet_env(),
    )
    shutil.rmtree(proj_dir, ignore_errors=True)
    exe = out_dir / (script.stem + (".exe" if os.name == "nt" else ""))
    if proc.returncode == 0 and exe.is_file():
        return exe, []
    blob = ((proc.stderr or "") + (proc.stdout or "")).strip() or "compile failed"
    return None, parse_compile_errors(script, blob)


_STDERR_HOOK = """using System;
using System.IO;
internal class StartupHook
{
    public static void Initialize()
    {
        var path = Environment.GetEnvironmentVariable("ALGOVERSE_CS_STDERR");
        if (path == null) return;
        var file = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
        Console.SetError(TextWriter.Synchronized(new StreamWriter(file) { AutoFlush = true }));
    }
}
"""


def stderr_hook(dotnet: str, exe: Path, work: Path) -> Path | None:
    """A startup hook that keeps ``Console.Error`` apart from ``Console.Out``.

    netcoredbg reports both streams as one. The hook writes standard error to a
    file which the tracer copies to its own stderr. Returns None when the hook
    cannot be built; the program then runs with the two streams merged.
    """
    from .compile_cache import cache_dir, cached_classes

    config = exe.with_suffix(".runtimeconfig.json")
    if not config.is_file():
        return None
    project = work / "hook-source"
    project.mkdir(parents=True, exist_ok=True)
    source = project / "StartupHook.cs"
    source.write_text(_STDERR_HOOK, encoding="utf-8")
    (project / "hook.csproj").write_text(
        '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework>'
        "<AssemblyName>AlgoverseHook</AssemblyName></PropertyGroup></Project>",
        encoding="utf-8",
    )

    def build(dest: Path) -> bool:
        # Debug, not Release: netcoredbg prints a "Just My Code" warning onto the
        # inferior's stdout for Release hooks, which would break byte-for-byte
        # stdout parity with an untraced run.
        proc = subprocess.run(
            [dotnet, "build", str(project / "hook.csproj"), "-c", "Debug", "-o", str(dest)],
            check=False, capture_output=True, text=True, env=dotnet_env(),
        )
        return proc.returncode == 0 and (dest / "AlgoverseHook.dll").is_file()

    # The project lives in a new directory each run, so the key is taken from a
    # copy at a fixed place in the user's own cache, never in the shared temp.
    keyed = cache_dir() / "csharp-stderr-hook.cs"
    keyed.write_text(_STDERR_HOOK, encoding="utf-8")
    ok, _hit = cached_classes(dotnet, keyed, work / "hook", std="csharp-hook", flags=("Debug",), build=build)
    if not ok:
        return None
    # A file-based build turns startup hooks off.
    settings = json.loads(config.read_text(encoding="utf-8"))
    settings["runtimeOptions"].setdefault("configProperties", {})["System.StartupHookProvider.IsSupported"] = True
    config.write_text(json.dumps(settings), encoding="utf-8")
    return work / "hook" / "AlgoverseHook.dll"


def compile_csharp(dotnet: str, script: Path, out_dir: Path) -> tuple[Path | None, list[str]]:
    """Compile one file-based C# program, reusing the output directory when it is unchanged.

    The stdin build is not cached: it embeds an absolute input path that is
    different on every run. A directory with another ``.cs`` file is not
    cached either, because that sibling is not part of this source key.
    The key includes this file's path so debug symbols stay tied to it.
    """
    from .compile_cache import cached_classes, lone_source

    errors: list[str] = []
    suffix = ".exe" if os.name == "nt" else ""

    def build(dest: Path) -> bool:
        dest.mkdir(parents=True, exist_ok=True)
        cwd = Path(tempfile.mkdtemp(prefix="algoverse-csbuild-"))
        cmd = [dotnet, "build", str(script.resolve()), "-c", "Debug", "-o", str(dest)]
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True, cwd=str(cwd), env=dotnet_env())
        shutil.rmtree(cwd, ignore_errors=True)
        if proc.returncode == 0 and (dest / (script.stem + suffix)).is_file():
            return True
        blob = ((proc.stderr or "") + (proc.stdout or "")).strip() or "compile failed"
        errors.extend(parse_compile_errors(script, blob))
        return False

    if lone_source(script, ".cs"):
        ok, _hit = cached_classes(
            dotnet,
            script,
            out_dir,
            std="csharp",
            flags=("Debug", "file-based", str(script.resolve())),
            build=build,
        )
    else:
        ok = build(out_dir)
    exe = out_dir / (script.stem + suffix)
    if not ok or not exe.is_file():
        return None, errors or ["ERROR compile error: compile failed"]
    return exe, []


def run_csharp(
    script: Path,
    argv: list[str],
    *,
    save: str | None,
    open_browser: bool,
    stdin_path: Path | None = None,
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
        if stdin_path is not None:
            exe, errors = compile_csharp_with_stdin(dotnet, script, work, stdin_path)
        else:
            exe, errors = compile_csharp(dotnet, script, work)
        if exe is None:
            for line in errors:
                _stderr(line)
            return 1
        from .netcoredbg import trace_csharp

        env = dotnet_env()
        errors_to = None
        hook = stderr_hook(dotnet, exe, work)
        if hook is None:
            _stderr("WARNING the program's stderr is shown on stdout in this run (the .NET hook did not build)")
        else:
            errors_to = work / "stderr.txt"
            errors_to.write_bytes(b"")
            env = {**env, "DOTNET_STARTUP_HOOKS": str(hook), "ALGOVERSE_CS_STDERR": str(errors_to)}
        rc = trace_csharp(
            netcoredbg=ncb,
            binary=exe,
            source=script,
            argv=argv,
            out=out,
            runtime=_runtime_banner(dotnet),
            env=env,  # DOTNET_ROOT: the apphost must find the runtime the SDK came with
            errors_to=errors_to,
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
