"""Language adapters for ``algoverse run``.

Python is implemented in ``algoverse.tracing``. Other languages are dispatched
from here. A shipped adapter still requires a verified toolchain at run time.
"""
from __future__ import annotations

from pathlib import Path

ADAPTERS = ("python", "javascript", "typescript", "c", "cpp", "go", "java", "rust", "csharp")


def runtime_js_trace() -> Path:
    return Path(__file__).resolve().parent / "runtime" / "js_trace.mjs"


def run_language(lang: str, script: Path, argv: list[str], *, save: str | None, open_browser: bool) -> int:
    if lang == "javascript":
        from .javascript import run_javascript
        return run_javascript(script, argv, save=save, open_browser=open_browser)
    if lang == "typescript":
        from .typescript import run_typescript
        return run_typescript(script, argv, save=save, open_browser=open_browser)
    if lang == "c":
        from .c import run_c
        return run_c(script, argv, save=save, open_browser=open_browser)
    if lang == "cpp":
        from .cpp import run_cpp
        return run_cpp(script, argv, save=save, open_browser=open_browser)
    if lang == "go":
        from .go import run_go
        return run_go(script, argv, save=save, open_browser=open_browser)
    if lang == "java":
        from .java import run_java
        return run_java(script, argv, save=save, open_browser=open_browser)
    if lang == "rust":
        from .rust import run_rust
        return run_rust(script, argv, save=save, open_browser=open_browser)
    if lang == "csharp":
        from .csharp import run_csharp
        return run_csharp(script, argv, save=save, open_browser=open_browser)
    raise KeyError(lang)
