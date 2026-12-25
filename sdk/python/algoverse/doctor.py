"""Environment and toolchain report for ``algoverse doctor`` (M7, M8).

A toolchain is *verified* only when a version command ran successfully this
invocation. *unverified* means a binary was found but the version command
failed. *missing* means nothing we know how to probe was on PATH.

Adapter status is independent of the toolchain probe: all nine IR v1
adapters are shipped. Finding a compiler (for example ``javac``) is not
by itself a claim that this machine can trace that language — doctor also
requires the tracer (gdb, dlv, javac, netcoredbg, tsc, …) where the
adapter needs one, and support is only advertised after conformance
passed where that toolchain exists.
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path
from typing import Any

# Nine languages the product aims to accept producers for (Python shipped;
# the rest are M8). JS and TS, C and C++ are listed separately.
LANGUAGES: tuple[tuple[str, str, tuple[tuple[str, ...], ...]], ...] = (
    ("python", "Python", (("python3", "--version"), ("python", "--version"))),
    ("javascript", "JavaScript", (("node", "--version"), ("bun", "--version"), ("deno", "--version"))),
    ("typescript", "TypeScript", (("tsc", "--version"),)),
    ("c", "C", (("gcc", "--version"), ("cc", "--version"), ("clang", "--version"))),
    ("cpp", "C++", (("g++", "--version"), ("c++", "--version"), ("clang++", "--version"))),
    ("java", "Java", (("java", "-version"), ("javac", "-version"))),
    ("rust", "Rust", (("rustc", "--version"),)),
    ("go", "Go", (("go", "version"),)),
    ("csharp", "C#", (("dotnet", "--version"), ("csc", "-version"))),
)

# env var that pins each tool (see algoverse/adapters/tools.py for the full search order)
_ENV_VARS = {"node": "ALGOVERSE_NODE", "tsc": "ALGOVERSE_TSC", "gcc": "ALGOVERSE_CC", "cc": "ALGOVERSE_CC",
             "g++": "ALGOVERSE_CXX", "c++": "ALGOVERSE_CXX", "java": "ALGOVERSE_JAVA", "javac": "ALGOVERSE_JAVAC",
             "rustc": "ALGOVERSE_RUSTC", "go": "ALGOVERSE_GO", "dotnet": "ALGOVERSE_DOTNET", "gdb": "ALGOVERSE_GDB",
             "dlv": "ALGOVERSE_DLV", "netcoredbg": "ALGOVERSE_NETCOREDBG"}

INSTALL_HINTS = {
    "javascript": "install Node.js (https://nodejs.org) or add it to PATH",
    "typescript": "npm install -g typescript  (or put tsc in a directory listed under [toolchains] in ~/.algoverse/config.toml)",
    "c": "install gcc or clang (MinGW-w64/MSYS2 on Windows, build-essential on Linux, Xcode tools on macOS) and gdb",
    "cpp": "install g++ or clang++ and gdb",
    "java": "install a JDK 11+ (a JRE is not enough); JAVA_HOME is honoured",
    "rust": "install rustup (https://rustup.rs) and a gdb that matches the target (64-bit gdb on Windows)",
    "go": "install Go, then: go install github.com/go-delve/delve/cmd/dlv@latest  (GOPATH/bin is searched)",
    "csharp": "install the .NET SDK 8+ and netcoredbg (https://github.com/Samsung/netcoredbg/releases)",
}

# Shipped IR v1 adapters. Everything else is planned, not present.
SHIPPED_ADAPTERS = {
    "python": "algoverse.tracing (sys.monitoring on 3.12+; settrace on 3.11)",
    "javascript": "algoverse.adapters.javascript (Node inspector / CDP)",
    "typescript": "algoverse.adapters.typescript (tsc + JS inspector, source maps)",
    "c": "algoverse.adapters.c (gcc/clang -std=c11 + GDB/MI)",
    "cpp": "algoverse.adapters.cpp (g++/clang++ -std=c++14 + GDB/MI)",
    "go": "algoverse.adapters.go (go build -N -l + Delve JSON-RPC)",
    "java": "algoverse.adapters.java (javac -g + JDI/JDWP)",
    "rust": "algoverse.adapters.rust (rustc -g + GDB/MI)",
    "csharp": "algoverse.adapters.csharp (dotnet + netcoredbg MI)",
}


def _run_version(argv: tuple[str, ...], timeout: float = 2.0) -> tuple[bool, str]:
    """Return (ok, text). Never raises. No shell, no network."""
    import subprocess

    raw = argv[0]
    exe = raw if Path(raw).is_file() else shutil.which(raw)
    if not exe:
        return False, ""
    run_env = None
    try:
        from algoverse.adapters.rust import rust_home_env
        extra = rust_home_env()
        if extra:
            import os
            run_env = os.environ.copy()
            run_env.update(extra)
    except Exception:  # noqa: BLE001
        run_env = None
    try:
        proc = subprocess.run(
            [exe, *argv[1:]],
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=run_env,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False, ""
    text = (proc.stdout or "") + (proc.stderr or "")
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    text = " ".join(first.split())
    return proc.returncode == 0 and bool(text), text[:200]



def _require_gdb_if_native(lang_id: str, rec: dict) -> dict:
    """C, C++, and Rust tracing need gdb in addition to a compiler."""
    if lang_id not in {"c", "cpp", "rust"} or rec.get("status") != "verified":
        return rec
    if lang_id not in SHIPPED_ADAPTERS:
        return rec
    if lang_id == "rust":
        from algoverse.adapters.rust import find_gdb
    else:
        from algoverse.adapters.c import find_gdb
    gdb = find_gdb()
    if not gdb:
        rec = dict(rec)
        rec["status"] = "unverified"
        rec["detail"] = "compiler is present but gdb is required to trace and was not found"
        return rec
    ok, text = _run_version((gdb, "--version"))
    if not ok:
        rec = dict(rec)
        rec["status"] = "unverified"
        rec["detail"] = "compiler is present but gdb --version failed"
        return rec
    rec = dict(rec)
    ver = rec.get("version") or ""
    rec["version"] = (ver + f"; {text}").strip("; ")
    return rec



def _require_dlv_if_go(lang_id: str, rec: dict) -> dict:
    """Go tracing needs Delve (dlv) in addition to the Go toolchain."""
    import subprocess
    if lang_id != "go" or rec.get("status") != "verified":
        return rec
    if lang_id not in SHIPPED_ADAPTERS:
        return rec
    from algoverse.adapters.go import find_dlv
    dlv = find_dlv()
    if not dlv:
        rec = dict(rec)
        rec["status"] = "unverified"
        rec["detail"] = "go is present but dlv is required to trace and was not found"
        return rec
    ok, text = _run_version((dlv, "version"))
    # dlv prints "Delve Debugger" on the first line and "Version: x.y.z" on the second.
    try:
        import subprocess
        proc = subprocess.run([dlv, "version"], check=False, capture_output=True, text=True, timeout=2)
        blob = (proc.stdout or proc.stderr or "")
        ver_line = next((ln.strip() for ln in blob.splitlines() if ln.strip().lower().startswith("version:")), "")
        if ver_line:
            text = "dlv " + ver_line.split(":", 1)[-1].strip()
            ok = True
    except (OSError, subprocess.TimeoutExpired):
        pass
    if not ok:
        rec = dict(rec)
        rec["status"] = "unverified"
        rec["detail"] = "go is present but dlv version failed"
        return rec
    rec = dict(rec)
    ver = rec.get("version") or ""
    rec["version"] = (ver + f"; {text}").strip("; ")
    return rec



def _require_javac_if_java(lang_id: str, rec: dict) -> dict:
    """Java tracing needs javac (a JDK), not just a JRE."""
    if lang_id != "java" or rec.get("status") != "verified":
        return rec
    if lang_id not in SHIPPED_ADAPTERS:
        return rec
    from algoverse.adapters.java import find_javac
    javac = find_javac()
    if not javac:
        rec = dict(rec)
        rec["status"] = "unverified"
        rec["detail"] = "java is present but javac is required to compile and was not found"
        return rec
    ok, text = _run_version((javac, "-version"))
    if not ok:
        rec = dict(rec)
        rec["status"] = "unverified"
        rec["detail"] = "java is present but javac -version failed"
        return rec
    rec = dict(rec)
    ver = rec.get("version") or ""
    rec["version"] = (ver + f"; javac {text}").strip("; ")
    return rec



def _require_netcoredbg_if_csharp(lang_id: str, rec: dict) -> dict:
    """C# tracing needs netcoredbg in addition to the .NET SDK."""
    if lang_id != "csharp" or rec.get("status") != "verified":
        return rec
    if lang_id not in SHIPPED_ADAPTERS:
        return rec
    from algoverse.adapters.csharp import find_netcoredbg
    ncb = find_netcoredbg()
    if not ncb:
        rec = dict(rec)
        rec["status"] = "unverified"
        rec["detail"] = "dotnet is present but netcoredbg is required to trace and was not found"
        return rec
    ok, text = _run_version((ncb, "--version"))
    if not ok:
        rec = dict(rec)
        rec["status"] = "unverified"
        rec["detail"] = "dotnet is present but netcoredbg --version failed"
        return rec
    rec = dict(rec)
    ver = rec.get("version") or ""
    rec["version"] = (ver + f"; {text}").strip("; ")
    return rec


def probe_language(lang_id: str, title: str, commands: tuple[tuple[str, ...], ...]) -> dict:
    if lang_id == "python":
        # The interpreter running doctor is verified by construction.
        ver = f"{sys.implementation.name} {sys.version.split()[0]}"
        return {
            "id": lang_id,
            "name": title,
            "status": "verified",
            "tool": Path(sys.executable).name,
            "version": ver,
            "path": sys.executable,
        }
    found: list[dict] = []
    for argv in commands:
        from algoverse.adapters import tools as _tools
        hits = _tools.which_all(argv[0], env_var=_ENV_VARS.get(argv[0]))
        if lang_id in ("c", "cpp") and hits:
            from algoverse.adapters.c import find_cc
            from algoverse.adapters.cpp import find_cxx
            pick = find_cc() if lang_id == "c" else find_cxx()
            if pick:  # the adapter's choice (newest version) is what runs, so it is what we verify
                hits = [(pick, "newest of PATH / toolchain dirs / standard locations")] + [h for h in hits if h[0] != pick]
        if not hits:
            continue
        # first candidate whose version command works (a PATH `dotnet` host without an SDK
        # must not hide a working SDK found in a toolchain dir)
        probed = []
        for exe, via in hits:
            ok, text = _run_version((exe, *argv[1:]))
            probed.append((exe, via, ok, text))
            if ok:
                break
        exe, via, ok, text = next((x for x in probed if x[2]), probed[0])
        rec: dict[str, Any] = {
            "id": lang_id,
            "name": title,
            "status": "verified" if ok else "unverified",
            "tool": argv[0],
            "version": text or ("version command failed" if not ok else ""),
            "path": exe,
            "found_via": via,
        }
        if not ok:
            rec["detail"] = "binary was found but the version command did not succeed"
        if ok:
            rec = _require_gdb_if_native(lang_id, rec)
            rec = _require_dlv_if_go(lang_id, rec)
            rec = _require_javac_if_java(lang_id, rec)
            rec = _require_netcoredbg_if_csharp(lang_id, rec)
            if rec["status"] != "verified":
                rec["hint"] = INSTALL_HINTS.get(lang_id)
            return rec
        rec["hint"] = INSTALL_HINTS.get(lang_id)
        found.append(rec)
    if found:
        return found[0]
    return {
        "id": lang_id,
        "name": title,
        "status": "missing",
        "tool": commands[0][0] if commands else None,
        "version": None,
        "path": None,
        "hint": INSTALL_HINTS.get(lang_id),
    }


def _backend() -> str:
    if sys.version_info >= (3, 12) and hasattr(sys, "monitoring"):
        return "sys.monitoring (CPython 3.12+)"
    return "sys.settrace (CPython 3.11, or forced)"


def _config_info() -> dict:
    from algoverse.adapters import tools
    p = tools.config_path()
    return {"path": str(p), "exists": p.is_file(), "toolchain_dirs": [str(d) for d in tools.toolchain_dirs()]}


def report() -> dict:
    from . import __version__
    from .standalone import studio_available, studio_dir

    try:
        from .runtime.paths import data_dir
        home = str(data_dir())
    except Exception:  # noqa: BLE001
        home = None
    studio = studio_available()
    languages = [probe_language(i, n, cmds) for i, n, cmds in LANGUAGES]
    adapters = []
    for lang_id, title, _cmds in LANGUAGES:
        if lang_id in SHIPPED_ADAPTERS:
            adapters.append({"id": lang_id, "name": title, "status": "shipped", "detail": SHIPPED_ADAPTERS[lang_id]})
        else:
            adapters.append({
                "id": lang_id,
                "name": title,
                "status": "not shipped",
                "detail": "no IR v1 adapter in this release; toolchain detection is not a claim of support",
            })
    return {
        "algoverse": __version__,
        "python": {
            "executable": sys.executable,
            "version": sys.version.split()[0],
            "implementation": sys.implementation.name,
            "backend": _backend(),
        },
        "studio": {
            "packaged": studio is not None,
            "path": str(studio) if studio else str(studio_dir()),
        },
        "data_dir": home,
        "config": _config_info(),
        "path_has_node": shutil.which("node") is not None or shutil.which("npm") is not None,
        "languages": languages,
        "adapters": adapters,
    }


def render(rep: dict) -> str:
    lines = [
        f"algoverse {rep['algoverse']}",
        f"Python     {rep['python']['version']} ({rep['python']['implementation']}) {rep['python']['executable']}",
        f"backend   {rep['python']['backend']}",
        f"Studio     {'packaged at ' + rep['studio']['path'] if rep['studio']['packaged'] else 'NOT packaged (' + rep['studio']['path'] + ')'}",
        f"data dir   {rep['data_dir'] or '(unavailable)'}",
        f"Node on PATH  {'yes' if rep['path_has_node'] else 'no'}",
        f"config     {rep['config']['path']}{'' if rep['config']['exists'] else ' (not present; optional)'}",
        f"toolchain dirs  {', '.join(rep['config']['toolchain_dirs']) or '(none; PATH and standard install locations are searched)'}",
        "",
        "Toolchains (verified = a version command succeeded this run; unverified = found but the version command failed; missing = not on PATH)",
    ]
    for lang in rep["languages"]:
        ver = lang.get("version") or ""
        path = f"  {lang['path']}" if lang.get("path") else ""
        via = f"  [{lang['found_via']}]" if lang.get("found_via") and lang["found_via"] != "PATH" else ""
        lines.append(f"  {lang['id']:<12} {lang['status']:<12} {ver}{path}{via}".rstrip())
        if lang["status"] != "verified" and lang.get("hint"):
            lines.append(f"  {'':<12} hint: {lang['hint']}")
    lines.append("")
    lines.append("IR v1 adapters (independent of whether a toolchain is installed)")
    for a in rep["adapters"]:
        lines.append(f"  {a['id']:<12} {a['status']:<12} {a['detail']}")
    return "\n".join(lines) + "\n"
