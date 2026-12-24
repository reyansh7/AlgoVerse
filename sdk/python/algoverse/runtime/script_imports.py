"""Let a traced script import what ``python script.py`` would.

The recorder has loaded standard modules the interpreter does not start with. A file beside the
script with one of those names (``types.py``, ``queue.py``) would never be imported: the program
would get the recorder's copy. While the program runs, such modules are taken out of
``sys.modules``; the recorder keeps its own references to them.
"""
from __future__ import annotations

import _imp
import importlib.machinery
import os
import pkgutil  # noqa: F401 - runpy.run_path imports it only once the script's folder is on the path
import subprocess
import sys
import tempfile

_KEPT = frozenset({"__main__", "algoverse", "encodings", "pkgutil"})


def _top(name: str) -> str:
    return name.partition(".")[0]


def _importable(folder: str) -> set[str]:
    """Top-level names ``import`` would find in ``folder``."""
    suffixes = sorted(importlib.machinery.all_suffixes(), key=len, reverse=True)
    names: set[str] = set()
    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                if entry.is_dir():
                    if any(os.path.isfile(os.path.join(entry.path, "__init__" + s)) for s in suffixes):
                        names.add(entry.name)
                    continue
                suffix = next((s for s in suffixes if entry.name.endswith(s)), None)
                if suffix:
                    names.add(entry.name[: -len(suffix)])
    except OSError:
        pass
    return {n for n in names if n.isidentifier()}


def _interpreter_modules() -> set[str] | None:
    """What this interpreter, started the same way, has loaded before a script's first line."""
    try:
        # From a file, not ``-c``: that loads ``linecache``, which a script does not start with.
        with tempfile.TemporaryDirectory() as folder:
            listing = os.path.join(folder, "modules.py")
            with open(listing, "w", encoding="utf-8") as out:
                out.write("import sys; sys.stdout.write(chr(10).join(sys.modules))\n")
            done = subprocess.run(
                [sys.executable, *subprocess._args_from_interpreter_flags(), "-P", listing],  # type: ignore[attr-defined]  # noqa: SLF001 - private; multiprocessing starts interpreters alike with it
                capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=30, check=True)
    except (OSError, subprocess.SubprocessError):
        return None
    return set(done.stdout.split())


def shadowed(folder: str) -> tuple[set[str], set[str]] | None:
    """(names beside the script that hide a loaded or standard module, the interpreter's own
    modules), or None when no file there can change what the program imports. Call before tracing
    starts: it may start a child interpreter."""
    builtin = set(sys.builtin_module_names)
    loaded = {_top(m) for m in sys.modules} | set(sys.stdlib_module_names)
    names = {n for n in _importable(folder) & loaded
             if n not in builtin and n not in _KEPT and not _imp.is_frozen(n)}
    if not names:
        return None
    native = _interpreter_modules()
    if native is None:
        return None
    names -= {_top(m) for m in native}
    return (names, native) if names else None


def hide(names: set[str], native: set[str]) -> dict:
    """Unload ``names``, and every module the recorder brought in that holds one of them (the
    program's ``import inspect`` must load it anew, against the program's ``types``)."""
    module_type, function_type = type(sys), type(hide)
    hidden = {m for m in sys.modules if _top(m) in names}
    grew = bool(hidden)
    while grew:
        grew = False
        for name, module in list(sys.modules.items()):
            if name in hidden or name in native or _top(name) in _KEPT:
                continue
            for value in list(getattr(module, "__dict__", {}).values()):
                source: object
                if isinstance(value, module_type):
                    source = value.__name__
                elif isinstance(value, (type, function_type)):
                    source = getattr(value, "__module__", None)
                else:
                    continue
                if isinstance(source, str) and (source in hidden or _top(source) in names):
                    hidden.add(name)
                    grew = True
                    break
    return {name: sys.modules.pop(name) for name in hidden}


def restore(names: set[str], removed: dict) -> None:
    """Give the recorder its modules back, dropping what the program loaded under those names."""
    for name in [m for m in sys.modules if _top(m) in names or m in removed]:
        del sys.modules[name]
    sys.modules.update(removed)
