"""Language adapters for ``algoverse run``.

Python is implemented in ``algoverse.tracing``. Other languages are dispatched
from here. A shipped adapter still requires a verified toolchain at run time.
"""
from __future__ import annotations

from pathlib import Path

ADAPTERS = ("python", "javascript", "typescript", "c", "cpp", "go", "java", "rust", "csharp")


def runtime_js_trace() -> Path:
    return Path(__file__).resolve().parent / "runtime" / "js_trace.mjs"


_STDIN_LANGUAGES = {"javascript", "typescript", "c", "cpp", "rust", "go", "java", "csharp"}


def run_language(lang: str, script: Path, argv: list[str], *, save: str | None, open_browser: bool, stdin_path: Path | None = None) -> int:
    if stdin_path is not None and lang not in _STDIN_LANGUAGES:
        import sys
        sys.stderr.write(
            f"algoverse: ERROR --input is not fed to the traced {lang} program\n"
            "algoverse:   confirmed: the file was not executed. "
            "Traced stdin is supported for every shipped language.\n"
        )
        return 2
    if lang == "javascript":
        from .javascript import run_javascript
        return run_javascript(script, argv, save=save, open_browser=open_browser, stdin_path=stdin_path)
    if lang == "typescript":
        from .typescript import run_typescript
        return run_typescript(script, argv, save=save, open_browser=open_browser, stdin_path=stdin_path)
    if lang == "c":
        from .c import run_c
        return run_c(script, argv, save=save, open_browser=open_browser, stdin_path=stdin_path)
    if lang == "cpp":
        from .cpp import run_cpp
        return run_cpp(script, argv, save=save, open_browser=open_browser, stdin_path=stdin_path)
    if lang == "go":
        from .go import run_go
        return run_go(script, argv, save=save, open_browser=open_browser, stdin_path=stdin_path)
    if lang == "java":
        from .java import run_java
        return run_java(script, argv, save=save, open_browser=open_browser, stdin_path=stdin_path)
    if lang == "rust":
        from .rust import run_rust
        return run_rust(script, argv, save=save, open_browser=open_browser, stdin_path=stdin_path)
    if lang == "csharp":
        from .csharp import run_csharp
        return run_csharp(script, argv, save=save, open_browser=open_browser, stdin_path=stdin_path)
    raise KeyError(lang)
