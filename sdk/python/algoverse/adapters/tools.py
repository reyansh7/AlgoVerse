"""Locate optional language toolchains (PATH, then ALGOVERSE_* overrides)."""
from __future__ import annotations

import os
import shutil
from pathlib import Path


def toolchain_dir() -> Path | None:
    raw = os.environ.get("ALGOVERSE_TOOLCHAIN_DIR")
    if raw:
        p = Path(raw)
        if p.is_dir():
            return p
    return None


def which(name: str, *, env_var: str | None = None, extra: list[Path] | None = None) -> str | None:
    if env_var:
        pinned = os.environ.get(env_var)
        if pinned:
            path = Path(pinned)
            if path.is_file():
                # A user may point at the extensionless npm shim on Windows.
                if os.name == "nt" and path.suffix == "" and path.with_suffix(".cmd").is_file():
                    return str(path.with_suffix(".cmd"))
                return str(path)
    found = shutil.which(name)
    if found:
        return found
    roots: list[Path] = []
    if extra:
        roots.extend(extra)
    td = toolchain_dir()
    if td is not None:
        roots.append(td / "node_modules" / ".bin")
        roots.append(td / "bin")
        roots.append(td)
    for root in roots:
        # On Windows the extensionless npm shim is not a Win32 application;
        # prefer tsc.cmd / tsc.exe.
        names = (f"{name}.cmd", f"{name}.exe", name) if os.name == "nt" else (name, f"{name}.cmd", f"{name}.exe")
        for cand_name in names:
            candidate = root / cand_name
            if candidate.is_file():
                return str(candidate)
    return None
