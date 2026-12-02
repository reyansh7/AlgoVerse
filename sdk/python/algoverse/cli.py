"""``algoverse`` command (C8).

``run`` compiles the file before any import or execution. ``open``, ``serve``,
``export``, ``inspect`` and ``doctor`` are implemented here (M7).
"""

from __future__ import annotations

import argparse
import runpy
import sys
import tempfile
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
    from .adapters.detect import detect_language
    lang = detect_language(path)
    if lang is None:
        _stderr(f"ERROR cannot detect language from {path.name} (unknown extension)")
        return 2
    if lang != "python":
        from .adapters import ADAPTERS, run_language
        if lang not in ADAPTERS:
            _stderr(f"ERROR no IR v1 adapter is shipped for {lang}")
            _stderr("  confirmed (observed): the file was not executed")
            return 2
        return run_language(lang, path, argv, save=save, open_browser=open_browser)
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


def _load_trace(path_s: str) -> tuple[Path, str] | int:
    from .standalone import TraceError, read_trace_text

    path = Path(path_s)
    try:
        return path, read_trace_text(path)
    except TraceError as exc:
        _stderr(f"ERROR {exc}")
        return 2


def cmd_export(trace: str, *, html: bool, out: str | None, title: str | None, theme: str) -> int:
    if not html:
        _stderr("ERROR export currently supports --html only")
        return 2
    loaded = _load_trace(trace)
    if isinstance(loaded, int):
        return loaded
    path, text = loaded
    from .standalone import TraceError, export_standalone_html

    dest = Path(out) if out else path.with_suffix(".html")
    if dest.suffix.lower() != ".html":
        dest = dest.with_suffix(dest.suffix + ".html") if dest.suffix else dest.with_suffix(".html")
    try:
        html_text = export_standalone_html(text, title=title or path.stem, theme=theme)
        dest.write_text(html_text, encoding="utf-8")
    except TraceError as exc:
        _stderr(f"ERROR {exc}")
        return 2
    except OSError as exc:
        _stderr(f"ERROR could not write {dest}: {exc}")
        return 2
    sys.stdout.write(str(dest) + "\n")
    return 0


def _rewrite_session(text: str, sid: str) -> list[str]:
    import json

    lines: list[str] = []
    first = True
    for raw in text.splitlines():
        if not raw.strip():
            continue
        if first:
            first = False
            try:
                ev = json.loads(raw)
            except json.JSONDecodeError:
                lines.append(raw)
                continue
            if isinstance(ev, dict) and ev.get("k") == "session":
                ev["session"] = sid
                raw = json.dumps(ev, ensure_ascii=True, separators=(",", ":"))
        lines.append(raw)
    return lines


def _open_via_hub(text: str) -> str:
    import uuid

    from .runtime import hub_client

    sid = str(uuid.uuid4())
    lines = _rewrite_session(text, sid)
    if not lines:
        raise RuntimeError("recording has no events")
    info = hub_client.ensure_hub()
    hub_client.post_lines(info, sid, lines)
    return info.studio_url(sid)


def _write_standalone_html(path: Path, text: str, dest: Path, theme: str) -> int:
    from .standalone import TraceError, export_standalone_html

    try:
        html_text = export_standalone_html(text, title=path.stem, theme=theme)
    except TraceError as exc:
        _stderr(f"ERROR {exc}")
        return 2
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(html_text, encoding="utf-8")
    except OSError as exc:
        _stderr(f"ERROR could not write {dest}: {exc}")
        return 2
    sys.stdout.write(str(dest) + "\n")
    return 0


def cmd_open(trace: str, *, out: str | None, open_browser: bool, theme: str) -> int:
    loaded = _load_trace(trace)
    if isinstance(loaded, int):
        return loaded
    path, text = loaded
    from .standalone import classify_trace

    classified = classify_trace(text)
    if classified["kind"] == "empty":
        _stderr("ERROR recording is empty")
        return 2
    if out:
        dest = Path(out)
        code = _write_standalone_html(path, text, dest, theme)
        if code != 0:
            return code
        uri = dest.resolve().as_uri()
    else:
        try:
            uri = _open_via_hub(text)
            sys.stdout.write(uri + "\n")
            _stderr(f"Studio {uri}")
        except Exception as exc:  # noqa: BLE001
            _stderr(f"WARNING hub replay failed ({type(exc).__name__}: {exc}); writing standalone HTML")
            dest = Path(tempfile.mkdtemp(prefix="algoverse-open-")) / f"{path.stem}.html"
            code = _write_standalone_html(path, text, dest, theme)
            if code != 0:
                return code
            uri = dest.resolve().as_uri()
    if open_browser:
        import webbrowser
        try:
            ok = webbrowser.open(uri, new=2)
        except Exception as exc:  # noqa: BLE001
            _stderr(f"WARNING could not open a browser: {exc}")
            return 0
        if not ok:
            _stderr(f"WARNING webbrowser.open returned false; open {uri} yourself")
    return 0


def cmd_inspect(trace: str, *, as_json: bool) -> int:
    loaded = _load_trace(trace)
    if isinstance(loaded, int):
        return loaded
    path, text = loaded
    from .standalone import inspect_trace

    summary = inspect_trace(path, text)
    if as_json:
        import json
        sys.stdout.write(json.dumps(summary, indent=2, default=str) + "\n")
        return 1 if summary.get("kind") == "empty" else 0
    lines = [
        f"file      {summary.get('path')}",
        f"format    {summary.get('format') or summary.get('kind')}",
        f"size      {summary.get('bytes')} bytes" + (" (gzip)" if summary.get("gzip") else ""),
    ]
    if summary.get("session"):
        lines.append(f"session   {summary['session']}")
    if summary.get("version"):
        lines.append(f"version   {summary['version']}")
    if summary.get("producer"):
        p = summary["producer"]
        bits = [x for x in (p.get("lang"), p.get("adapter"), p.get("runtime")) if x]
        if bits:
            lines.append("producer  " + " / ".join(bits))
    if "events" in summary:
        lines.append(f"events    {summary['events']}")
    if summary.get("gaps"):
        lines.append(f"gaps      {len(summary['gaps'])} ({', '.join(summary['gaps'][:6])})")
    else:
        lines.append("gaps      0")
    if "diags" in summary:
        lines.append(f"diags     {summary['diags']}")
    if "lanes" in summary:
        lines.append(f"lanes     {summary['lanes']}")
    if "sources" in summary:
        lines.append(f"sources   {summary['sources']}")
    if "outcome" in summary:
        lines.append(f"outcome   {summary.get('outcome') or 'unknown'}  complete={summary.get('complete')}")
    if summary.get("note"):
        lines.append(f"note      {summary['note']}")
    if summary.get("problems"):
        lines.append("problems")
        for p in summary["problems"]:
            lines.append(f"  - {p}")
    else:
        lines.append("problems  none")
    sys.stdout.write("\n".join(lines) + "\n")
    return 1 if summary.get("kind") == "empty" else 0


def cmd_doctor(*, as_json: bool) -> int:
    from .doctor import render, report

    rep = report()
    if as_json:
        import json
        sys.stdout.write(json.dumps(rep, indent=2) + "\n")
    else:
        sys.stdout.write(render(rep))
    return 0 if rep["studio"]["packaged"] else 1


def cmd_toolchain(action: str, directory: str | None) -> int:
    from .adapters import tools

    if action == "add":
        d = Path(directory or "").expanduser()
        if not d.is_dir():
            _stderr(f"ERROR not a directory: {directory}")
            return 2
        cfg = tools.add_toolchain_dir(str(d.resolve()))
        sys.stdout.write(f"added {d.resolve()} to {cfg}\n")
        return 0
    cfgp = tools.config_path()
    sys.stdout.write(f"config  {cfgp}{'' if cfgp.is_file() else ' (not present)'}\n")
    for d in tools.toolchain_dirs():
        sys.stdout.write(f"dir     {d}\n")
    return 0


def cmd_serve(*, port: int, idle: float, open_browser: bool) -> int:
    from .runtime.hub import serve
    from .runtime.paths import data_dir, ensure_private_dir
    from .standalone import studio_available

    if studio_available() is None:
        _stderr("WARNING Studio assets are not packaged; the hub will start but GET / will be empty until a wheel with _studio is installed")
    home = ensure_private_dir(data_dir())
    srv = serve(port, idle, home, ready_out=None)
    url = f"http://127.0.0.1:{srv.port}/#token={srv.token}"
    _stderr(f"hub listening on http://127.0.0.1:{srv.port}/  (idle {idle:.0f}s)")
    if sys.stderr.isatty():
        _stderr(f"Studio {url}")
    else:
        _stderr(f"token written to {home / 'hub.json'}")
    if open_browser:
        import webbrowser
        try:
            webbrowser.open(url, new=2)
        except Exception as exc:  # noqa: BLE001
            _stderr(f"WARNING could not open a browser: {exc}")
    import threading
    watcher = threading.Thread(target=srv.idle_watch, daemon=True)
    watcher.start()
    try:
        srv.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        srv.stopping.set()
        try:
            srv.server_close()
        except Exception:  # noqa: BLE001
            pass
        try:
            import json
            import os
            hub_json = home / "hub.json"
            if hub_json.exists() and json.loads(hub_json.read_text(encoding="utf-8")).get("pid") == os.getpid():
                hub_json.unlink()
        except (OSError, ValueError):
            pass
    return 0


def _parser() -> argparse.ArgumentParser:
    from . import __version__

    p = argparse.ArgumentParser(
        prog="algoverse",
        description="Algoverse: trace a program and inspect the recording.",
    )
    p.add_argument("--version", action="version", version=f"algoverse {__version__}")
    sub = p.add_subparsers(dest="cmd", required=True)

    run = sub.add_parser("run", help="compile a script, then trace-execute it")
    run.add_argument("script", help="source file to compile, then trace-execute (language from the extension)")
    run.add_argument("args", nargs="*", help="arguments forwarded to the script")
    run.add_argument("--open", action="store_true", help="open the Studio (off by default for the CLI)")
    run.add_argument("--save", metavar="PATH", help="write an .avtrace on exit")

    op = sub.add_parser("open", help="open a saved .avtrace (or legacy v0.x JSON) in the Studio")
    op.add_argument("trace", help="path to an .avtrace, .avtrace.gz, or v0.x .json recording")
    op.add_argument("--out", metavar="HTML", help="write the standalone HTML here instead of a temp file")
    op.add_argument("--no-browser", action="store_true", help="write the HTML but do not launch a browser")
    op.add_argument("--theme", choices=("dark", "light"), default="dark")

    sv = sub.add_parser("serve", help="start the local hub in the foreground")
    sv.add_argument("--port", type=int, default=0, help="loopback port (default: ephemeral)")
    sv.add_argument("--idle", type=float, default=600.0, help="exit after this many seconds without requests")
    sv.add_argument("--open", action="store_true", help="open the Studio in a browser")

    ex = sub.add_parser("export", help="write a self-contained HTML recording")
    ex.add_argument("trace", help="path to a recording")
    ex.add_argument("--html", action="store_true", help="emit standalone HTML (required)")
    ex.add_argument("-o", "--out", metavar="PATH", help="output path (default: <trace>.html)")
    ex.add_argument("--title", help="document title")
    ex.add_argument("--theme", choices=("dark", "light"), default="dark")

    insp = sub.add_parser("inspect", help="summarise a recording")
    insp.add_argument("trace", help="path to a recording")
    insp.add_argument("--json", action="store_true", dest="as_json", help="print a JSON summary")

    tc = sub.add_parser("toolchain", help="manage the directories searched for compilers and debuggers")
    tcs = tc.add_subparsers(dest="tc_cmd", required=True)
    tca = tcs.add_parser("add", help="remember a directory that contains toolchains (written to ~/.algoverse/config.toml)")
    tca.add_argument("dir")
    tcs.add_parser("list", help="show the config file and the directories searched")

    doc = sub.add_parser("doctor", help="report the environment and language toolchains")
    doc.add_argument("--json", action="store_true", dest="as_json", help="print a JSON report")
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
    if args.cmd == "open":
        return cmd_open(args.trace, out=args.out, open_browser=not args.no_browser, theme=args.theme)
    if args.cmd == "serve":
        return cmd_serve(port=args.port, idle=args.idle, open_browser=bool(args.open))
    if args.cmd == "export":
        return cmd_export(args.trace, html=bool(args.html), out=args.out, title=args.title, theme=args.theme)
    if args.cmd == "inspect":
        return cmd_inspect(args.trace, as_json=bool(args.as_json))
    if args.cmd == "doctor":
        return cmd_doctor(as_json=bool(args.as_json))
    if args.cmd == "toolchain":
        return cmd_toolchain(args.tc_cmd, getattr(args, "dir", None))
    _stderr(f"unknown command: {args.cmd}")
    return 2
