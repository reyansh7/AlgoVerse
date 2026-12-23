"""``algoverse`` command (C8).

``run`` compiles the file before any import or execution. ``open``, ``serve``,
``export``, ``inspect`` and ``doctor`` are implemented here (M7).
"""

from __future__ import annotations

import argparse
import codecs
import os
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


class _BufTee:
    """Go replays the program by writing to stdout.buffer, which skips a text wrapper."""

    def __init__(self, real, parts: list[str]):
        self.real = real
        self.parts = parts
        # Writes end anywhere, so a character may arrive in two of them.
        self.decoder = codecs.getincrementaldecoder("utf-8")("replace")

    def write(self, data):
        if isinstance(data, bytes):
            self.parts.append(self.decoder.decode(data))
        else:
            self.parts.append(str(data))
        return self.real.write(data)

    def flush(self) -> None:
        self.real.flush()

    def __getattr__(self, name: str):
        return getattr(self.real, name)


class _Tee:
    """Copy writes to the real stdout while keeping them for an expected-output check."""

    def __init__(self, real):
        self.real = real
        self.parts: list[str] = []
        buf = getattr(real, "buffer", None)
        self.buffer = _BufTee(buf, self.parts) if buf is not None else None

    def write(self, text: str) -> int:
        self.parts.append(text)
        return self.real.write(text)

    def flush(self) -> None:
        self.real.flush()

    def __getattr__(self, name: str):
        return getattr(self.real, name)


def cmd_run(script: str, argv: list[str], *, open_browser: bool, save: str | None, stdin_path: str | None = None, timeout: float | None = None,
            import_dir: Path | None = None) -> int:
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
        fed = Path(stdin_path) if stdin_path else None
        if timeout is not None:
            os.environ["ALGOVERSE_RUN_TIMEOUT"] = repr(float(timeout))  # read by the native and Java adapters
        return run_language(lang, path, argv, save=save, open_browser=open_browser, stdin_path=fed)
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
    from .tracing.api import TraceTimeout, trace

    options: dict = {"open": open_browser, "name": path.name, "scope": "files"}
    if save:
        options["save"] = save
    if timeout is not None:
        options["timeout"] = float(timeout)
    if not open_browser:
        options["live"] = False
    script = os.path.abspath(path)  # as the interpreter names a script
    old_argv = sys.argv
    old_stdin = sys.stdin
    stdin_fh = open(stdin_path, encoding="utf-8-sig") if stdin_path else None
    sys.argv = [str(path), *argv]
    if stdin_fh is not None:
        sys.stdin = stdin_fh
    # ``python script.py`` imports the modules beside the script; running it by path does not add that folder.
    home = str(import_dir or os.path.dirname(os.path.realpath(script)))
    if open_browser:
        # Live Studio loads these from a thread while the program runs: load them before its folder is on the path.
        import encodings.idna  # noqa: F401
        import webbrowser  # noqa: F401

        from .runtime import hub_client  # noqa: F401
    from .runtime import script_imports

    beside = script_imports.shadowed(home)  # a sibling ``types.py`` must win as it does untraced
    recording = None
    try:
        with trace(_script=True, **options) as recording:
            # On the path only while the program runs: a file beside it must not stand in for one of the recorder's modules.
            removed = script_imports.hide(*beside) if beside else {}
            sys.path.insert(0, home)
            try:
                runpy.run_path(script, run_name="__main__")
            finally:
                if home in sys.path:
                    sys.path.remove(home)
                if beside:
                    script_imports.restore(beside[0], removed)
        status = 0
    except SystemExit as exc:
        code = exc.code
        if code in (0, None):
            status = 0
        elif isinstance(code, int):
            status = int(code)
        else:
            print(code, file=sys.stderr)
            status = 1
    except TraceTimeout:
        status = 124
    except BaseException as exc:  # noqa: BLE001 - report it as the interpreter would
        # Start at the program's own frame; ours and runpy's are not its frames.
        tb = exc.__traceback__
        while tb is not None and tb.tb_frame.f_code.co_filename != script:
            tb = tb.tb_next
        if getattr(exc, "__algoverse_limit__", False) and tb is not None:
            # Untraced, the call that was refused and the recorder are not on the stack.
            entries = []
            at = tb
            while at is not None:
                entries.append(at)
                at = at.tb_next
            if len(entries) > 2:
                entries[-3].tb_next = None
        sys.excepthook(type(exc), exc.with_traceback(tb), tb)
        status = 1
    finally:
        # The recording is closed. What still runs (atexit handlers, threads) imports as it would untraced.
        sys.path.insert(0, home)
        sys.argv = old_argv
        sys.stdin = old_stdin
        if stdin_fh is not None:
            stdin_fh.close()
    if recording is not None and recording.outcome == "timeout":
        _stderr(f"stopped the program after {timeout:g}s (--timeout); the recording holds what ran until then")
        return 124  # also when the program caught the interrupt and ended some other way
    if status == 0 and recording is not None and recording.save_error is not None:
        return 1  # the program succeeded; the recording the caller asked for was not written
    return status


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
    from .standalone import PARTIAL, TraceError, export_standalone_html, inspect_trace

    problems = inspect_trace(path, text)["problems"]
    if any(p != PARTIAL for p in problems):
        _stderr(_printable(f"ERROR {path} is not a valid recording; nothing was written\n"
                           + "\n".join(f"  - {p}" for p in problems)))
        return 2
    for p in problems:
        _stderr(f"WARNING {p}")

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


def cmd_open(trace: str, *, out: str | None, open_browser: bool, theme: str, print_uri: bool = True) -> int:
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
            if print_uri:  # `open` answers with the URL; `run` keeps stdout for the program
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
            from .runtime import hub_client
            ok = webbrowser.open(hub_client.launch_url(uri), new=2)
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
        return 1 if summary.get("problems") else 0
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
    # The text comes from the recording, which may be someone else's: no control byte may reach the terminal.
    sys.stdout.write(_printable("\n".join(lines)) + "\n")
    return 1 if summary.get("problems") else 0


def _printable(text: str) -> str:
    """``text`` with every control character except the line break replaced by ``?``."""
    return "".join("?" if (ord(c) < 32 and c != "\n") or 127 <= ord(c) <= 159 else c for c in text)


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
    import threading

    def browse() -> None:
        import webbrowser
        try:
            from .runtime import hub_client
            webbrowser.open(hub_client.launch_url(url), new=2)
        except Exception as exc:  # noqa: BLE001
            _stderr(f"WARNING could not open a browser: {exc}")

    # The launch code is asked of this hub, so it must be serving by then.
    if open_browser:
        threading.Thread(target=browse, daemon=True).start()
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


def cmd_test(script: str, cases: str, *, timeout: float, open_browser: bool) -> int:
    """Run contest-style cases without tracing. ``--open`` traces the first failure."""
    path = Path(script)
    if not path.is_file():
        _stderr(f"ERROR file not found: {script}")
        return 2
    import json

    from .judge import compare_output, load_cases, run_untraced

    try:
        loaded = load_cases(Path(cases))
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        _stderr(f"ERROR could not read cases: {exc}")
        return 2
    failed = 0
    first: dict[str, str] | None = None
    for i, case in enumerate(loaded, start=1):
        result = run_untraced(path, case["input"], timeout=timeout)
        label = f"case {i} ({case['name']})"
        if result["status"] == "unsupported":
            _stderr(f"ERROR test cases are untraced for {result['lang']} in this release")
            _stderr("  supported here: Python, JavaScript, TypeScript, C, C++, Java, Rust, Go and C#.")
            return 2
        if result["status"] == "compile":
            _stderr(f"{label}  compilation error")
            if result["stderr"]:
                _stderr(result["stderr"].splitlines()[0])
            return 1
        if result["status"] == "error":
            _stderr(f"ERROR {result['stderr'] or 'could not run the case'}")
            return 2
        if result["status"] == "timeout":
            failed += 1
            _stderr(f"{label}  timeout after {timeout:g}s")
            continue
        if result["exit"] not in (0, None):
            failed += 1
            _stderr(f"{label}  runtime error (exit {result['exit']})")
            if result["stderr"]:
                _stderr(result["stderr"].splitlines()[0][:240])
        elif not compare_output(result["stdout"], case["output"]):
            failed += 1
            _stderr(f"{label}  wrong answer")
            _stderr(f"  expected  {normalize_preview(case['output'])}")
            _stderr(f"  actual    {normalize_preview(result['stdout'])}")
            if result["truncated"]:
                _stderr("  output was truncated")
            if first is None:
                first = case
        else:
            _stderr(f"{label}  accepted")
    passed = len(loaded) - failed
    _stderr(f"{passed}/{len(loaded)} passed")
    if first is not None and open_browser:
        import tempfile
        fd, name = tempfile.mkstemp(prefix="algoverse-case-", suffix=".txt")
        os_write(fd, first["input"])
        _stderr("tracing the first wrong answer")
        try:
            cmd_run(script, [], open_browser=True, save=None, stdin_path=name)
        finally:
            Path(name).unlink(missing_ok=True)
    return 1 if failed else 0


def cmd_call(script: str, cases: str, *, timeout: float, open_browser: bool) -> int:
    """Run Solution-method cases. ``--open`` traces the first failure."""
    path = Path(script)
    if not path.is_file():
        _stderr(f"ERROR file not found: {script}")
        return 2
    if path.suffix.lower() != ".py":
        _stderr("ERROR call currently runs a Python Solution class or function")
        _stderr("  confirmed: the file was not executed. Other languages use `algoverse run --input`.")
        return 2
    import json
    import subprocess
    from .leetcode import load_call_cases

    try:
        _cls, _method, loaded = load_call_cases(Path(cases))
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        _stderr(f"ERROR could not read cases: {exc}")
        return 2
    failed = 0
    first = None
    runner = (
        "import json, sys\n"
        "from pathlib import Path\n"
        "from algoverse.leetcode import run_one\n"
        # -P keeps the current directory off the path; the solution's own directory is added, as for
        # ``python solution.py``, only after the modules above are loaded.
        "sys.path.insert(0, str(Path(sys.argv[1]).resolve().parent))\n"
        "print(json.dumps(run_one(Path(sys.argv[1]), json.loads(sys.argv[2]))))\n"
    )
    for i, case in enumerate(loaded, start=1):
        try:
            proc = subprocess.run(
                [sys.executable, "-P", "-c", runner, str(path), json.dumps(case)],
                capture_output=True, text=True, timeout=timeout, check=False,
            )
        except subprocess.TimeoutExpired:
            failed += 1
            _stderr(f"case {i} ({case['name']})  timeout after {timeout:g}s")
            continue
        if proc.returncode != 0:
            failed += 1
            line = (proc.stderr or proc.stdout or "the case raised").strip().splitlines()
            _stderr(f"case {i} ({case['name']})  runtime error")
            if line:
                _stderr(f"  {line[-1][:240]}")
            if first is None:
                first = case
            continue
        try:
            result = json.loads(proc.stdout.strip().splitlines()[-1])
        except (json.JSONDecodeError, IndexError):
            failed += 1
            _stderr(f"case {i} ({case['name']})  runtime error")
            continue
        if result.get("ok"):
            _stderr(f"case {i} ({case['name']})  accepted")
        else:
            failed += 1
            _stderr(f"case {i} ({case['name']})  wrong answer")
            _stderr(f"  expected  {normalize_preview(json.dumps(result.get('expected')))}")
            _stderr(f"  actual    {normalize_preview(json.dumps(result.get('actual')))}")
            if first is None:
                first = case
    passed = len(loaded) - failed
    _stderr(f"{passed}/{len(loaded)} passed")
    if first is not None and open_browser:
        _stderr("tracing the first wrong answer")
        _trace_call(path, first)
    return 1 if failed else 0


def _trace_call(script: Path, case: dict) -> None:
    """Copy the solution and call the failing case so Studio shows that execution."""
    import json
    import tempfile
    body = script.read_text(encoding="utf-8")
    trailer = (
        "\n\nimport json as _av_json\n"
        "from algoverse.leetcode import build as _av_build, dump as _av_dump\n"
        f"_av_case = _av_json.loads({json.dumps(json.dumps(case))})\n"
        "_av_ns = globals()\n"
        "_av_cls = _av_ns.get(_av_case['class'])\n"
        "_av_fn = getattr(_av_cls(), _av_case['method']) if _av_cls else _av_ns[_av_case['method']]\n"
        "print(_av_json.dumps(_av_dump(_av_fn(*[_av_build(a, _av_ns) for a in _av_case['args']]))))\n"
    )
    fd, name = tempfile.mkstemp(prefix="algoverse-call-", suffix=".py")
    import os
    os.write(fd, (body + trailer).encode("utf-8"))
    os.close(fd)
    try:
        cmd_run(name, [], open_browser=True, save=None, import_dir=script.resolve().parent)
    finally:
        Path(name).unlink(missing_ok=True)


def normalize_preview(text: str) -> str:
    from .judge import normalize
    shown = normalize(text).replace("\n", "\\n")
    return shown if len(shown) <= 160 else shown[:157] + "..."


def os_write(fd: int, text: str) -> None:
    import os
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)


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
    run.add_argument("--open", action="store_true", help="open Studio (this is already the default)")
    run.add_argument("--no-open", action="store_true", help="trace without opening Studio")
    run.add_argument("--save", metavar="PATH", help="write an .avtrace on exit")
    run.add_argument("--input", metavar="FILE", help="file fed to the program's stdin")
    run.add_argument("--expected", metavar="FILE", help="compare the program's stdout with this file")
    run.add_argument("--timeout", type=float, metavar="SECONDS", help="stop the program after this long (exit 124) and keep the recording of what ran; default: never")

    test = sub.add_parser("test", help="run stdin/stdout cases without tracing")
    test.add_argument("script", help="source file (Python, JavaScript, TypeScript, C, C++, Java, Rust, Go, or C#)")
    test.add_argument("--cases", required=True, metavar="JSON", help="JSON file with a cases list of input/output strings")
    test.add_argument("--timeout", type=float, default=5.0, help="seconds per case (default 5)")
    test.add_argument("--open", action="store_true", help="trace the first wrong answer and open Studio")

    call = sub.add_parser("call", help="call a Python Solution method with JSON cases")
    call.add_argument("script", help="Python file defining Solution or a function")
    call.add_argument("--cases", required=True, metavar="JSON", help="JSON with class, method, and cases of args/output")
    call.add_argument("--timeout", type=float, default=5.0, help="seconds per case (default 5)")
    call.add_argument("--open", action="store_true", help="trace the first wrong answer and open Studio")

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


def _without_bom(path: str) -> str:
    """A Windows editor often writes a BOM. Feed the program the bytes after it."""
    raw = Path(path).read_bytes()
    if not raw.startswith(b"\xef\xbb\xbf"):
        return path
    import os
    import tempfile
    fd, name = tempfile.mkstemp(prefix="algoverse-stdin-", suffix=".txt")
    os.write(fd, raw[3:])
    os.close(fd)
    return name


def _run_and_compare(args) -> int:
    expected = None
    if args.expected:
        try:
            expected = Path(args.expected).read_text(encoding="utf-8-sig")
        except OSError as exc:
            _stderr(f"ERROR could not read --expected: {exc}")
            return 2
    if args.input and not Path(args.input).is_file():
        _stderr(f"ERROR file not found: {args.input}")
        return 2
    stdin_path = _without_bom(args.input) if args.input else None
    tee = _Tee(sys.stdout) if expected is not None else None
    from .tracing.api import _resolve_open

    if tee is not None:
        sys.stdout = tee
    try:
        code = cmd_run(
            args.script,
            list(args.args),
            open_browser=_resolve_open(True if args.open else False if args.no_open else None),
            save=args.save,
            stdin_path=stdin_path,
            timeout=args.timeout,
        )
    finally:
        if tee is not None:
            sys.stdout = tee.real
        if stdin_path is not None and stdin_path != args.input:
            Path(stdin_path).unlink(missing_ok=True)  # the copy without the byte order mark
    if expected is None:
        return code
    from .judge import compare_output
    actual = "".join(tee.parts) if tee is not None else ""
    if compare_output(actual, expected):
        _stderr("accepted")
        return code
    _stderr("wrong answer")
    _stderr(f"  expected  {normalize_preview(expected)}")
    _stderr(f"  actual    {normalize_preview(actual)}")
    return code if code not in (0, None) else 1


def _die_by_signal(number: int) -> None:
    """End the way the traced program did, so a shell or a judge sees the same
    status. Called after the recording is saved."""
    import signal

    sys.stdout.flush()
    sys.stderr.flush()
    try:
        signal.signal(number, signal.SIG_DFL)
    except (OSError, ValueError):  # SIGKILL cannot be reset and needs no reset
        pass
    os.kill(os.getpid(), number)


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = _parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 1
    if args.cmd == "run":
        code = _run_and_compare(args)
        if code < 0 and os.name != "nt":
            _die_by_signal(-code)
        return code
    if args.cmd == "test":
        return cmd_test(args.script, args.cases, timeout=float(args.timeout), open_browser=bool(args.open))
    if args.cmd == "call":
        return cmd_call(args.script, args.cases, timeout=float(args.timeout), open_browser=bool(args.open))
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
