"""Locate optional language toolchains without manual configuration.

Search order for every tool (first hit wins; ``which_all`` lists them all):

1. ``ALGOVERSE_<TOOL>`` override (a file path), e.g. ``ALGOVERSE_GDB``.
2. ``[tools]`` in the user config file (``~/.algoverse/config.toml``, or the
   file named by ``ALGOVERSE_CONFIG``).
3. ``PATH``.
4. Toolchain directories: ``ALGOVERSE_TOOLCHAIN_DIR`` (one or several, separated
   by the OS path separator), ``[toolchains] dirs`` from the config file and
   ``~/.algoverse/toolchains``. Each directory is searched with the usual
   layouts (``bin``, ``node_modules/.bin``, ``cargo/bin``, ``w64devkit/bin``,
   ``dotnet``, ``go/bin``, ``netcoredbg`` and one level of ``*/bin``).
5. Standard install locations for the tool (Program Files, JAVA_HOME,
   GOROOT/GOPATH, CARGO_HOME / ``~/.cargo/bin``, DOTNET_ROOT, npm global,
   Homebrew, MSYS2, scoop, sdkman, nvm, ...).

``where_found`` tells the user which rule matched. ``newest`` reads ``--version``.
``compatible_compiler`` also links a tiny program and asks gdb to start it, so a
newer binary from an incompatible toolchain is not chosen over one that works.
"""
from __future__ import annotations

import glob
import os
import shutil
import sys
from pathlib import Path

_NT = os.name == "nt"


# ------------------------------------------------------------------ config
def config_path() -> Path:
    raw = os.environ.get("ALGOVERSE_CONFIG")
    if raw:
        return Path(raw)
    return Path.home() / ".algoverse" / "config.toml"


_CFG_CACHE: tuple[tuple[str, float], dict] | None = None


def load_config() -> dict:
    """Parsed config (TOML subset via ``tomllib``); ``{}`` when absent or invalid."""
    global _CFG_CACHE
    p = config_path()
    try:
        st = p.stat()
    except OSError:
        return {}
    key = (str(p), st.st_mtime)
    if _CFG_CACHE and _CFG_CACHE[0] == key:
        return _CFG_CACHE[1]
    try:
        import tomllib
        with open(p, "rb") as fh:
            data = tomllib.load(fh)
    except Exception:  # noqa: BLE001 - a bad config must never break a run
        data = {}
    _CFG_CACHE = (key, data)
    return data


def add_toolchain_dir(path: str) -> Path:
    """Append ``path`` to ``[toolchains] dirs`` in the user config (creates it)."""
    p = config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    cfg = load_config()
    dirs = list(cfg.get("toolchains", {}).get("dirs", []))
    norm = str(Path(path).expanduser())
    if norm not in dirs:
        dirs.append(norm)
    tools = cfg.get("tools", {})
    lines = ["# Algoverse user configuration (see docs/toolchains.md)", "", "[toolchains]",
             "dirs = [" + ", ".join(_toml_str(d) for d in dirs) + "]"]
    if tools:
        lines += ["", "[tools]"] + [f"{k} = {_toml_str(str(v))}" for k, v in tools.items()]
    p.write_text("\n".join(lines) + "\n", encoding="utf-8")
    global _CFG_CACHE
    _CFG_CACHE = None
    return p


def _toml_str(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


# ------------------------------------------------------------------ toolchain dirs
def toolchain_dirs() -> list[Path]:
    """All user-level toolchain directories, in priority order."""
    out: list[Path] = []
    raw = os.environ.get("ALGOVERSE_TOOLCHAIN_DIR")
    if raw:
        out += [Path(x) for x in raw.split(os.pathsep) if x]
    out += [Path(x).expanduser() for x in load_config().get("toolchains", {}).get("dirs", []) if isinstance(x, str)]
    out.append(Path.home() / ".algoverse" / "toolchains")
    seen: set[str] = set()
    res = []
    for d in out:
        k = os.path.normcase(str(d))
        if k not in seen and d.is_dir():
            seen.add(k)
            res.append(d)
    return res


def toolchain_dir() -> Path | None:
    """First toolchain directory (compat helper)."""
    dirs = toolchain_dirs()
    return dirs[0] if dirs else None


_LAYOUTS = ("node_modules/.bin", "bin", "cargo/bin", "w64devkit/bin", "dotnet", "netcoredbg", "netcoredbg/netcoredbg",
            "go/bin", "mingw64/bin", "usr/bin", "")


def _layout_roots(base: Path) -> list[Path]:
    roots = [base / sub if sub else base for sub in _LAYOUTS]
    try:
        for child in sorted(base.iterdir()):
            if child.is_dir() and (child / "bin").is_dir():
                roots.append(child / "bin")
    except OSError:
        pass
    return roots


# ------------------------------------------------------------------ standard locations
def _env(n: str) -> Path | None:
    v = os.environ.get(n)
    return Path(v) if v else None


def _globs(*patterns: str) -> list[Path]:
    out: list[Path] = []
    for pat in patterns:
        try:
            out += [Path(p) for p in sorted(glob.glob(pat), reverse=True)]
        except OSError:
            pass
    return out


def standard_roots(name: str) -> list[Path]:
    """Directories where a stock install of ``name`` normally lives (not on PATH by default)."""
    home = Path.home()
    r: list[Path] = []
    base = name.lower()
    pf = [Path(p) for p in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramW6432")) if p] if _NT else []
    local = _env("LOCALAPPDATA")
    appdata = _env("APPDATA")
    if base in ("java", "javac"):
        jh = _env("JAVA_HOME")
        if jh:
            r.append(jh / "bin")
        r += [Path(p) / "bin" for p in _globs(*(f"{x}/Java/jdk*" for x in pf), *(f"{x}/Microsoft/jdk*" for x in pf),
                                              *(f"{x}/Eclipse Adoptium/jdk*" for x in pf), *(f"{x}/Amazon Corretto/jdk*" for x in pf),
                                              *(f"{x}/Zulu/zulu*" for x in pf),
                                              "/usr/lib/jvm/*", "/Library/Java/JavaVirtualMachines/*/Contents/Home",
                                              str(home / ".sdkman/candidates/java/current"), str(home / ".jdks/*")) if Path(p).is_dir()]
        r += [Path("/opt/homebrew/opt/openjdk/bin"), Path("/usr/local/opt/openjdk/bin")]
    elif base in ("go", "dlv", "gofmt"):
        gr = _env("GOROOT")
        if gr:
            r.append(gr / "bin")
        gp = os.environ.get("GOPATH")
        for g in ((gp.split(os.pathsep) if gp else []) + [str(home / "go")]):
            r.append(Path(g) / "bin")
        gb = _env("GOBIN")
        if gb:
            r.insert(0, gb)
        r += [Path(x) / "Go" / "bin" for x in pf] + [Path("/usr/local/go/bin"), Path("/usr/lib/go/bin"), Path("/opt/homebrew/bin")]
    elif base in ("rustc", "cargo", "rustup"):
        ch = _env("CARGO_HOME")
        if ch:
            r.append(ch / "bin")
        r.append(home / ".cargo" / "bin")
    elif base in ("dotnet", "csc"):
        dr = _env("DOTNET_ROOT")
        if dr:
            r.append(dr)
        r += [Path(x) / "dotnet" for x in pf] + [home / ".dotnet", Path("/usr/share/dotnet"), Path("/usr/lib/dotnet"),
                                                    Path("/usr/local/share/dotnet"), Path("/opt/homebrew/opt/dotnet/libexec")]
    elif base == "netcoredbg":
        r += [home / ".algoverse" / "tools" / "netcoredbg", home / ".local" / "bin", Path("/usr/local/bin"), Path("/opt/netcoredbg"),
              Path("/usr/bin")]
        if local:
            r += [local / "netcoredbg", local / "Programs" / "netcoredbg"]
        r += [home / ".dotnet" / "tools", home / "netcoredbg"]
    elif base in ("node", "npm", "npx", "tsc"):
        if appdata:
            r.append(appdata / "npm")
        r += [Path(x) / "nodejs" for x in pf]
        if local:
            r.append(local / "Programs" / "nodejs")
        r += [home / ".npm-global" / "bin", home / ".volta" / "bin", home / ".local" / "bin", Path("/usr/local/bin"),
              Path("/opt/homebrew/bin")]
        r += [Path(p) / "bin" for p in _globs(str(home / ".nvm/versions/node/*"), str(home / ".fnm/node-versions/*/installation"))]
        npm_prefix = _env("NPM_CONFIG_PREFIX")
        if npm_prefix:
            r += [npm_prefix, npm_prefix / "bin"]
    elif base in ("gcc", "g++", "cc", "c++", "clang", "clang++", "gdb", "lldb", "make"):
        r += [Path("C:/msys64/mingw64/bin"), Path("C:/msys64/ucrt64/bin"), Path("C:/msys64/clang64/bin"), Path("C:/MinGW/bin"),
              Path("C:/mingw64/bin"), Path("C:/w64devkit/bin"), Path("C:/TDM-GCC-64/bin"), Path("C:/ProgramData/mingw64/mingw64/bin"),
              Path("C:/Program Files/LLVM/bin"), home / "scoop" / "shims", home / "scoop" / "apps" / "mingw" / "current" / "bin",
              home / "scoop" / "apps" / "gdb" / "current" / "bin", Path("C:/ProgramData/chocolatey/bin"),
              Path("/usr/local/bin"), Path("/opt/homebrew/bin"), Path("/opt/local/bin"), Path("/usr/bin")]
        r += _globs("C:/ProgramData/mingw64/mingw64/bin", str(home / "AppData/Local/Programs/*/bin"))
    elif base == "bun":
        r.append(home / ".bun" / "bin")
    elif base == "deno":
        r.append(home / ".deno" / "bin")
    r.append(home / ".algoverse" / "tools")
    return [p for p in r if p]


def _candidates_in(root: Path, name: str) -> list[Path]:
    names = (f"{name}.exe", f"{name}.cmd", f"{name}.bat", name) if _NT else (name, f"{name}.exe", f"{name}.cmd")
    return [root / n for n in names if (root / n).is_file()]


def _named_in_path(folder: Path) -> bool:
    wanted = os.path.normcase(os.path.realpath(folder))
    if wanted != os.path.normcase(os.path.realpath(os.getcwd())):
        return True
    return any(os.path.normcase(os.path.realpath(entry)) == wanted
               for entry in os.environ.get("PATH", "").split(os.pathsep) if entry not in ("", "."))


# Local system, administrators, TrustedInstaller.
_SYSTEM_OWNERS = {"S-1-5-18", "S-1-5-32-544",
                  "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"}


def _trusted_location(path: Path) -> bool:
    """Whether a program in a well-known folder was put there by this user or the system.

    Any user may create ``C:\\mingw64`` on Windows, and every match found is run.
    """
    if not _NT:
        return True
    from .win_owner import current_user_sid, owner_sid

    mine = _SYSTEM_OWNERS | {current_user_sid()}
    return all(owner_sid(str(item)) in mine for item in (path, path.parent))


def _pinned(name: str, env_var: str | None) -> str | None:
    if env_var:
        pinned = os.environ.get(env_var)
        if pinned:
            path = Path(pinned)
            if path.is_file():
                if _NT and path.suffix == "" and path.with_suffix(".cmd").is_file():
                    return str(path.with_suffix(".cmd"))
                return str(path)
    cfg = load_config().get("tools", {})
    for key in (name, name.replace("+", "p")):
        v = cfg.get(key)
        if isinstance(v, str) and Path(v).expanduser().is_file():
            return str(Path(v).expanduser())
    return None


def which_all(name: str, *, env_var: str | None = None, extra: list[Path] | None = None) -> list[tuple[str, str]]:
    """Every distinct match as ``(path, how)`` in priority order (``how``: env, config, PATH, extra, toolchain, standard)."""
    found: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(p: str | Path, how: str) -> None:
        k = os.path.normcase(os.path.realpath(str(p)))
        if k not in seen:
            seen.add(k)
            found.append((str(p), how))

    pin = _pinned(name, env_var)
    if pin:
        add(pin, "env/config")
    on_path = shutil.which(name)
    # Windows searches the current directory first, which may hold anything.
    if on_path and (not _NT or _named_in_path(Path(on_path).parent)):
        add(on_path, "PATH")
    for root in extra or []:
        for c in _candidates_in(root, name):
            add(c, "extra")
    for base in toolchain_dirs():
        for root in _layout_roots(base):
            for c in _candidates_in(root, name):
                add(c, f"toolchain dir {base}")
    for root in standard_roots(name):
        for c in _candidates_in(root, name):
            if _trusted_location(c):
                add(c, f"standard location {root}")
    return found


def which(name: str, *, env_var: str | None = None, extra: list[Path] | None = None) -> str | None:
    hits = which_all(name, env_var=env_var, extra=extra)
    if not hits:
        return None
    # on Windows a bare npm shim is not a Win32 application; which_all already tries .cmd/.exe first
    return hits[0][0]


_WORKING: dict[tuple[str, tuple[str, ...]], str | None] = {}


def first_working(name: str, version_args: tuple[str, ...] = ("--version",), *, env_var: str | None = None) -> str | None:
    """First candidate for ``name`` whose version command exits 0 (cached per process)."""
    import subprocess
    key = (name, version_args)
    if key in _WORKING:
        return _WORKING[key]
    best: str | None = None
    for path, _how in which_all(name, env_var=env_var):
        try:
            r = subprocess.run([path, *version_args], capture_output=True, timeout=10, check=False)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if r.returncode == 0:
            best = path
            break
    _WORKING[key] = best
    return best


_NEWEST: dict[tuple[str, ...], str | None] = {}


def newest(names: tuple[str, ...], *, env_var: str | None = None, version_args: tuple[str, ...] = ("--version",)) -> str | None:
    """Candidate with the highest version among every match for ``names`` (an explicit pin always wins).

    "Modern compiler where available": a user-level gcc 14 in a toolchain directory beats an old
    MinGW gcc on PATH. Candidates whose version command fails are skipped; ties keep search order."""
    import subprocess
    pin = _pinned(names[0], env_var)
    if pin:
        return pin
    key = names + (env_var or "",)
    if key in _NEWEST:
        return _NEWEST[key]
    cands: list[tuple[tuple[int, ...], int, str]] = []
    seen: set[str] = set()
    order = 0
    for nm in names:
        for path, _how in which_all(nm):
            k = os.path.normcase(os.path.realpath(path))
            if k in seen:
                continue
            seen.add(k)
            try:
                r = subprocess.run([path, *version_args], capture_output=True, text=True, timeout=10, check=False)
            except (OSError, subprocess.TimeoutExpired):
                continue
            if r.returncode != 0:
                continue
            cands.append((exe_version_tuple((r.stdout or r.stderr or "").splitlines()[0] if (r.stdout or r.stderr) else ""), order, path))
            order += 1
    cands.sort(key=lambda c: (tuple(-x for x in c[0]) or (0,), c[1]))
    best = cands[0][2] if cands else None
    _NEWEST[key] = best
    return best


def where_found(name: str, *, env_var: str | None = None) -> str | None:
    hits = which_all(name, env_var=env_var)
    return hits[0][1] if hits else None


# ------------------------------------------------------------------ binaries
def pe_is_64bit(path: str) -> bool | None:
    """True/False for a Windows PE file (x86_64 / i386); None when unknown (not Windows or unreadable)."""
    try:
        with open(path, "rb") as fh:
            head = fh.read(4096)
        if head[:2] != b"MZ":
            return None
        off = int.from_bytes(head[0x3C:0x40], "little")
        if off + 6 > len(head):
            with open(path, "rb") as fh:
                fh.seek(off)
                sig = fh.read(6)
        else:
            sig = head[off:off + 6]
        if sig[:4] != b"PE\0\0":
            return None
        machine = int.from_bytes(sig[4:6], "little")
        return machine in (0x8664, 0xAA64)
    except OSError:
        return None


def exe_version_tuple(text: str) -> tuple[int, ...]:
    import re
    m = re.search(r"(\d+)\.(\d+)(?:\.(\d+))?", text or "")
    return tuple(int(x) for x in m.groups() if x is not None) if m else ()


_STD_CACHE: dict[tuple[str, str], str] = {}


def compiler_std(compiler: str, lang: str) -> str:
    """Highest ``-std=`` the installed compiler is known to accept for ``lang`` ('c' or 'cpp').

    Probed by compiling a trivial program (not guessed from the version string alone); the
    answer is cached per compiler. Falls back to the conservative baseline (c11 / c++14)."""
    key = (compiler, lang)
    if key in _STD_CACHE:
        return _STD_CACHE[key]
    import subprocess
    import tempfile
    cands = ("c17", "c11") if lang == "c" else ("c++20", "c++17", "c++14")
    base = "c11" if lang == "c" else "c++14"
    ext = ".c" if lang == "c" else ".cpp"
    pick = base
    try:
        with tempfile.TemporaryDirectory(prefix="av-std-") as d:
            src = Path(d) / f"probe{ext}"
            src.write_text("int main(void){return 0;}\n", encoding="utf-8")
            for std in cands:
                try:
                    r = subprocess.run([compiler, f"-std={std}", "-fsyntax-only", str(src)], capture_output=True, timeout=15,
                                       check=False)
                except (OSError, subprocess.TimeoutExpired):
                    break
                if r.returncode == 0:
                    pick = std
                    break
    except OSError:
        pass
    _STD_CACHE[key] = pick
    return pick


def describe(name: str, *, env_var: str | None = None) -> str:
    h = which_all(name, env_var=env_var)
    return f"{h[0][0]} ({h[0][1]})" if h else "not found"


def _rank_compilers(names: tuple[str, ...], env_var: str | None) -> list[str]:
    """Compiler paths: GCC before Clang (GDB reads GCC's debug information best, and a
    Clang release number is not comparable with GCC's), then highest version first.
    An explicit pin is a one-element list."""
    import subprocess
    pin = _pinned(names[0], env_var)
    if pin:
        return [pin]
    cands: list[tuple[bool, tuple[int, ...], int, str]] = []
    seen: set[str] = set()
    order = 0
    for nm in names:
        for path, _how in which_all(nm):
            k = os.path.normcase(os.path.realpath(path))
            if k in seen:
                continue
            seen.add(k)
            try:
                r = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=10, check=False)
            except (OSError, subprocess.TimeoutExpired):
                continue
            if r.returncode != 0:
                continue
            text = (r.stdout or r.stderr or "").splitlines()
            first = text[0] if text else ""
            cands.append(("clang" in first.lower(), exe_version_tuple(first), order, path))
            order += 1
    cands.sort(key=lambda c: (c[0], tuple(-x for x in c[1]) or (0,), c[2]))
    return [c[3] for c in cands]


def _kept_probe(compiler: str, lang: str) -> tuple[str, str] | None:
    """Link a stdlib program and return ``(exe, directory)``. The caller deletes the directory.

    A version string is not enough: a newer Clang can be unusable with the
    headers installed beside it.
    """
    import subprocess
    import tempfile
    if lang == "cpp":
        src = "#include <vector>\nint main(){std::vector<int> v; v.push_back(1); return v.size()==1?0:1;}\n"
        ext, std = ".cpp", "c++14"
    else:
        src = "#include <stdio.h>\nint main(void){return 0;}\n"
        ext, std = ".c", "c11"
    d = tempfile.mkdtemp(prefix="av-link-")
    try:
        path = Path(d) / f"probe{ext}"
        path.write_text(src, encoding="utf-8")
        exe = Path(d) / ("probe.exe" if _NT else "probe")
        r = subprocess.run(
            [compiler, f"-std={std}", "-O0", "-g", "-o", str(exe), str(path)],
            capture_output=True, timeout=30, check=False,
        )
        if r.returncode == 0 and exe.is_file():
            return str(exe), d
    except (OSError, subprocess.TimeoutExpired):
        pass
    shutil.rmtree(d, ignore_errors=True)
    return None


_GDB_OK: dict[tuple[str, str], bool] = {}


def gdb_can_start(gdb: str, binary: str, *, cache_key: str | None = None) -> bool:
    """True when ``gdb`` can load ``binary`` and run it to a stop or a normal exit.

    ``The program is not being run`` means this debugger cannot own that executable
    (wrong ABI, bitness, or a shell wrapper that exits before the inferior exists).
    """
    import subprocess
    import tempfile
    key = None
    if cache_key:
        key = (os.path.normcase(gdb), cache_key)
        if key in _GDB_OK:
            return _GDB_OK[key]
    # Windows GDB has no startup-with-shell, and an unknown setting aborts the script.
    shell = "" if _NT else "set startup-with-shell off\n"
    program = Path(binary).as_posix()
    script = f'set auto-load off\nset pagination off\nset confirm off\n{shell}file "{program}"\nbreak main\nrun\nquit\n'
    ok = False
    try:
        with tempfile.TemporaryDirectory(prefix="av-gdb-") as d:
            commands = Path(d) / "probe.gdb"
            # Windows GDB reads file names in the system code page.
            commands.write_text(script, encoding="mbcs" if _NT else "utf-8", errors="replace")
            # Run from the script's folder, so no argument holds a space (see GdbSession.start).
            r = subprocess.run(
                [gdb, "--nx", "--batch", "-x", commands.name],
                capture_output=True, text=True, timeout=20, check=False, cwd=d,
            )
        text = f"{r.stdout or ''}\n{r.stderr or ''}"
        bad = ("The program is not being run" in text or "not in executable format" in text
               or "Unrecognized file format" in text or "not compatible" in text.lower())
        good = "Breakpoint" in text or "exited normally" in text or "exited with code" in text
        ok = good and not bad
    except (OSError, subprocess.TimeoutExpired):
        ok = False
    if key is not None:
        _GDB_OK[key] = ok
    return ok


_TOOLCHAIN: dict[tuple, str | None] = {}


def _choice_file(names: tuple[str, ...], lang: str, gdbs: list[str]) -> Path | None:
    """Where the choice for exactly this set of tools is remembered between runs."""
    import hashlib

    from .compile_cache import cache_dir

    parts = [lang, *names, os.environ.get("PATH", ""), "|"]
    for path in [p for name in names for p, _how in which_all(name)] + ["|"] + gdbs:
        try:
            parts.append(f"{path}@{os.stat(path).st_mtime_ns}")
        except OSError:
            parts.append(path)
    digest = hashlib.sha256("\0".join(parts).encode("utf-8", "replace")).hexdigest()[:24]
    try:
        return cache_dir() / f"toolchain-{digest}.json"
    except OSError:
        return None  # an unwritable cache only costs time


def _read_choice(stored: Path | None) -> str | None:
    import json

    if stored is None:
        return None
    try:
        chosen = json.loads(stored.read_text(encoding="utf-8"))["compiler"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return chosen if isinstance(chosen, str) and os.path.isfile(chosen) else None


def _write_choice(stored: Path | None, chosen: str) -> None:
    import json

    if stored is None:
        return
    try:
        stored.write_text(json.dumps({"compiler": chosen}), encoding="utf-8")
    except OSError:
        pass


def compatible_compiler(names: tuple[str, ...], *, lang: str, env_var: str | None = None) -> str | None:
    """Newest compiler that can link the standard library and that the installed gdb can run.

    A higher version number from a different toolchain is not a reason to pick it.
    When no debugger is installed, the newest compiler that links is returned so
    compile-only use still works. When a debugger is installed but cannot run any
    candidate, the newest compiler that links is still returned: tracing then fails
    honestly instead of pretending a run completed.
    """
    pin = _pinned(names[0], env_var)
    if pin:
        return pin
    key = (lang, names, env_var or "")
    if key in _TOOLCHAIN:
        return _TOOLCHAIN[key]
    gdbs = [p for p, _how in which_all("gdb", env_var="ALGOVERSE_GDB")]
    stored = _choice_file(names, lang, gdbs)
    remembered = _read_choice(stored)
    if remembered is not None:
        _TOOLCHAIN[key] = remembered
        return remembered
    ranked = _rank_compilers(names, env_var)
    chosen: str | None = None
    linked: list[str] = []
    for compiler in ranked:
        kept = _kept_probe(compiler, lang)
        if kept is None:
            continue
        exe, directory = kept
        linked.append(compiler)
        try:
            if not gdbs or any(gdb_can_start(g, exe) for g in gdbs[:4]):
                chosen = compiler
                break
        finally:
            shutil.rmtree(directory, ignore_errors=True)
    if chosen is not None:  # only a pairing that worked is worth remembering
        _write_choice(stored, chosen)
    if chosen is None and linked:
        chosen = linked[0]
    _TOOLCHAIN[key] = chosen
    return chosen


__all__ = ["which", "which_all", "where_found", "toolchain_dir", "toolchain_dirs", "config_path", "load_config",
           "add_toolchain_dir", "first_working", "newest", "pe_is_64bit", "compiler_std", "standard_roots", "describe",
           "compatible_compiler", "gdb_can_start", "sys"]
