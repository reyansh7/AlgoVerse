"""Reuse a compiled binary when the source, flags, and compiler are unchanged.

The cache key is the source bytes, the standard, the flag list, and the
compiler's version string. A local ``#include "..."`` skips the cache,
because a header can change without the main file changing. A failed
compile is not stored. The compiler version is read once per binary
mtime and kept beside the cache, so a warm run does not ask again.
"""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
from pathlib import Path

from ..runtime.paths import ensure_private_dir

_MAX_ENTRIES = 40
_LOCAL_INCLUDE = re.compile(r"""#\s*include\s*["]""")


def cache_dir() -> Path:
    root = Path(os.environ.get("ALGOVERSE_CACHE", Path.home() / ".algoverse" / "cache"))
    path = root / "cc"
    return ensure_private_dir(path)  # what is cached here is later run


def compiler_version(cc: str) -> str:
    """First line of ``cc --version``, reused until that binary's mtime changes."""
    try:
        mtime = Path(cc).stat().st_mtime_ns
    except OSError:
        mtime = 0
    stamp = cache_dir() / (hashlib.sha256(cc.encode("utf-8", "replace")).hexdigest()[:16] + ".ver")
    try:
        lines = stamp.read_text(encoding="utf-8").splitlines()
        if len(lines) >= 2 and lines[0] == str(mtime):
            return lines[1]
    except OSError:
        pass
    version = "unknown"
    for args in ([cc, "--version"], [cc, "version"]):
        try:
            proc = subprocess.run(args, check=False, capture_output=True, text=True, timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            continue
        line = ((proc.stdout or proc.stderr or "").splitlines() or [""])[0][:160]
        if proc.returncode == 0 and line:
            version = line
            break
    try:
        stamp.write_text(f"{mtime}\n{version}\n", encoding="utf-8")
    except OSError:
        pass
    return version


def artifact_key(source: bytes, *, cc: str, std: str, flags: tuple[str, ...]) -> str | None:
    """None when the source includes a local header and must be compiled fresh."""
    if _LOCAL_INCLUDE.search(source.decode("utf-8", "replace")):
        return None
    blob = b"\0".join([
        source,
        std.encode(),
        "\n".join(flags).encode(),
        compiler_version(cc).encode(),
    ])
    return hashlib.sha256(blob).hexdigest()


def _prune(directory: Path) -> None:
    files = [p for p in directory.iterdir() if p.suffix in {".bin", ".zip"}]
    if len(files) <= _MAX_ENTRIES:
        return
    files.sort(key=lambda p: p.stat().st_mtime)
    for old in files[: len(files) - _MAX_ENTRIES]:
        old.unlink(missing_ok=True)


def cached_compile(
    cc: str,
    script: Path,
    dest: Path,
    *,
    std: str,
    flags: tuple[str, ...] = ("-g", "-O0"),
    build,
) -> tuple[bool, bool]:
    """Copy a cached binary to ``dest``, or call ``build(dest)`` and store it.

    Returns ``(ok, hit)``. ``build`` returns True when ``dest`` is a good binary.
    """
    try:
        source = script.read_bytes()
    except OSError:
        return build(dest), False
    # Debug information records where the file was compiled. The same bytes at
    # another path need their own build, or no frame is recognised as the user's.
    key = artifact_key(source, cc=cc, std=std, flags=(*flags, str(script.resolve())))
    dest.parent.mkdir(parents=True, exist_ok=True)
    if key is None:
        return build(dest), False
    cached = cache_dir() / f"{key}.bin"
    if cached.is_file() and cached.stat().st_size > 0:
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(cached, dest)
        return True, True
    if not build(dest):
        return False, False
    try:
        cached.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(dest, cached)
        _prune(cached.parent)
    except OSError:
        pass
    return True, False


def lone_source(script: Path, suffix: str) -> bool:
    """True when no other file of this suffix shares the directory.

    A package with siblings can change without this file changing, so it is
    not a safe cache key.
    """
    try:
        here = script.resolve()
    except OSError:
        return False
    return not any(p.resolve() != here for p in script.parent.glob(f"*{suffix}"))


def cached_classes(cc: str, script: Path, out_dir: Path, *, std: str, flags: tuple[str, ...] = (), build) -> tuple[bool, bool]:
    """Reuse a directory of class files. ``build(out_dir)`` returns True on success."""
    import zipfile

    try:
        source = script.read_bytes()
    except OSError:
        return build(out_dir), False
    # Debug information records where the file was compiled. The same bytes at
    # another path need their own build, or no frame is recognised as the user's.
    key = artifact_key(source, cc=cc, std=std, flags=(*flags, str(script.resolve())))
    out_dir.mkdir(parents=True, exist_ok=True)
    if key is None:
        return build(out_dir), False
    zpath = cache_dir() / f"{key}.zip"
    if zpath.is_file() and zpath.stat().st_size > 0:
        with zipfile.ZipFile(zpath) as zf:
            zf.extractall(out_dir)
        return True, True
    if not build(out_dir):
        return False, False
    try:
        zpath.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zpath, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for path in out_dir.rglob("*"):
                if path.is_file():
                    zf.write(path, path.relative_to(out_dir).as_posix())
        _prune(zpath.parent)
    except OSError:
        pass
    return True, False
