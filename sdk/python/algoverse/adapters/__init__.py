"""Language adapters for ``algoverse run``.

Python is implemented in ``algoverse.tracing``. Other languages are dispatched
from here. A shipped adapter still requires a verified toolchain at run time.
"""
from __future__ import annotations

import os
import sys
import tempfile
import threading
from pathlib import Path

ADAPTERS = ("python", "javascript", "typescript", "c", "cpp", "go", "java", "rust", "csharp")


def runtime_js_trace() -> Path:
    return Path(__file__).resolve().parent / "runtime" / "js_trace.mjs"


# Checked by the release gates. Python is traced elsewhere and is not dispatched here.
_RELEASED_LANGUAGES = {"cpp", "java"}
_STDIN_LANGUAGES = {"javascript", "typescript", "c", "cpp", "rust", "go", "java", "csharp"}


def stdin_is_console(stream=None) -> bool:
    """True only when a person can type into stdin.

    Windows reports the NUL device as a tty, so there the console API decides.
    """
    stream = sys.stdin if stream is None else stream
    try:
        if stream is None or not stream.isatty():
            return False
        if sys.platform != "win32":
            return True
        import ctypes
        import msvcrt

        mode = ctypes.c_ulong()
        handle = ctypes.c_void_p(msvcrt.get_osfhandle(stream.fileno()))
        return bool(ctypes.windll.kernel32.GetConsoleMode(handle, ctypes.byref(mode)))
    except (OSError, ValueError, AttributeError):
        return False


STDIN_NOTICE_SECONDS = 3.0


def spool_piped_stdin(stdin_path: Path | None) -> Path | None:
    """Turn a redirected pipe into a file. A terminal is left alone so the program can read it live.

    GDB's own stdin is the machine-interface pipe, so an unread pipe on the CLI
    would never reach ``cin``. Reading it here is the pipe; a tty is not consumed.
    """
    if stdin_path is not None:
        return stdin_path
    stream = sys.stdin
    if stream is None or stdin_is_console(stream):
        return None
    done = threading.Event()

    def announce() -> None:
        if not done.wait(STDIN_NOTICE_SECONDS):
            sys.stderr.write("algoverse: waiting for the end of input on stdin; "
                             "close it, redirect from the null device, or use --input FILE\n")
            sys.stderr.flush()

    notice = threading.Thread(target=announce, daemon=True)
    notice.start()
    try:
        data = stream.buffer.read()
    except (AttributeError, ValueError):  # no byte stream behind sys.stdin, so nothing was piped to it
        return None
    except OSError as exc:
        # Returning None would hand the program the debugger's command pipe.
        sys.stderr.write(f"algoverse: could not read piped input ({exc}); the program sees an empty stdin\n")
        data = b""
    finally:
        done.set()
        notice.join()
    # Empty input still becomes a file: the program must see end of file, not
    # inherit the debugger's own command pipe.
    fd, name = tempfile.mkstemp(prefix="algoverse-stdin-", suffix=".txt")
    with os.fdopen(fd, "wb") as out:  # os.write may stop short of a large input
        out.write(data)
    return Path(name)


def run_language(lang: str, script: Path, argv: list[str], *, save: str | None, open_browser: bool, stdin_path: Path | None = None) -> int:
    supplied = stdin_path is not None
    stdin_path = spool_piped_stdin(stdin_path)
    spooled = stdin_path is not None and not supplied
    try:
        if stdin_path is not None and lang not in _STDIN_LANGUAGES:
            sys.stderr.write(
                f"algoverse: ERROR --input is not fed to the traced {lang} program\n"
                "algoverse:   confirmed: the file was not executed. "
                "Traced stdin is supported for every shipped language.\n"
            )
            return 2
        # Only to a person: captured stderr is the program's own.
        if lang not in _RELEASED_LANGUAGES and sys.stderr.isatty():
            sys.stderr.write(
                f"algoverse: {lang} tracing is experimental; "
                "the recording may be wrong or incomplete\n"
            )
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
    finally:
        if spooled and stdin_path is not None:
            try:
                stdin_path.unlink()
            except OSError:
                pass
