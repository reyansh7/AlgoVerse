"""``algoverse`` command (C8). ``run`` is implemented here; other subcommands land in M7.

``algoverse run script.py`` compiles the file *before* any import or execution
so a syntax error is reported without running user or dependency code.
"""

from __future__ import annotations

import argparse
import runpy
import sys
import tokenize
from pathlib import Path

from .diagnostics import compile_report, syntax_report


def _stderr(msg: str) -> None:
    try:
        sys.stderr.write(f"algoverse: {msg}\n")
    except Exception:  # noqa: BLE001
        pass


def _read_source(path: Path) -> tuple[str | None, list[str] | None]:
    """Return (source, None) or (None, compile-report lines). Never imports the file."""
    try:
        with tokenize.open(path) as fh:
            return fh.read(), None
    except SyntaxError as exc:
        # Invalid encoding cookie: a compile-time problem, not a parse of the body.
        return None, compile_report(str(path), BaseException.__str__(exc) or "invalid encoding")
    except (UnicodeDecodeError, LookupError, OSError) as exc:
        return None, compile_report(str(path), f"{type(exc).__name__}: {exc}")


def _compile_source(path: Path, source: str) -> tuple[object | None, list[str] | None]:
    try:
        return compile(source, str(path), "exec", dont_inherit=True), None
    except SyntaxError as exc:
        if exc.filename is None:
            exc.filename = str(path)
        return None, syntax_report(exc)
    except (ValueError, OverflowError) as exc:
        return None, compile_report(str(path), f"{type(exc).__name__}: {exc}")


def cmd_run(script: str, argv: list[str], *, open_browser: bool, save: str | None) -> int:
    path = Path(script)
    if not path.is_file():
        _stderr(f"ERROR file not found: {script}")
        return 2
    source, err = _read_source(path)
    if err is not None:
        for line in err:
            _stderr(line)
        return 1
    _code, err = _compile_source(path, source or "")
    if err is not None:
        for line in err:
            _stderr(line)
        return 1
    # Syntax is confirmed good. Only now load the tracer and execute.
    from .tracing.api import trace

    options: dict = {"open": open_browser, "name": path.name, "scope": "files"}
    if save:
        options["save"] = save
    if not open_browser:
        options["live"] = False
    old_argv = sys.argv
    sys.argv = [str(path), *argv]
    try:
        with trace(**options):
            runpy.run_path(str(path), run_name="__main__")
        return 0
    except SystemExit as exc:
        code = exc.code
        if code in (0, None):
            return 0
        return int(code) if isinstance(code, int) else 1
    except BaseException:
        return 1
    finally:
        sys.argv = old_argv


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="algoverse",
        description="Algoverse: trace a program and inspect the recording.",
    )
    sub = p.add_subparsers(dest="cmd", required=True)
    run = sub.add_parser("run", help="compile a script, then trace-execute it")
    run.add_argument("script", help="Python file to run as __main__")
    run.add_argument("args", nargs="*", help="arguments forwarded to the script")
    run.add_argument("--open", action="store_true", help="open the Studio (off by default for the CLI)")
    run.add_argument("--save", metavar="PATH", help="write an .avtrace on exit")
    # Placeholders so `algoverse --help` already names the M7 commands.
    for name, help_ in (
        ("open", "open a saved .avtrace in the Studio (M7)"),
        ("serve", "start the hub in the foreground (M7)"),
        ("export", "write a self-contained HTML recording (M7)"),
        ("inspect", "summarise a recording (M7)"),
        ("doctor", "report the environment (M7)"),
    ):
        sp = sub.add_parser(name, help=help_)
        sp.add_argument("rest", nargs="*", help=argparse.SUPPRESS)
    return p


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = _parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 1
    if args.cmd == "run":
        return cmd_run(args.script, list(args.args), open_browser=bool(args.open), save=args.save)
    _stderr(f"'{args.cmd}' is not implemented yet (M7 prepare-not-publish)")
    return 2
