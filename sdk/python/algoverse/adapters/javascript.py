"""JavaScript IR v1 adapter: real tracing via the Node inspector protocol."""
from __future__ import annotations

import os
import re
import subprocess
import sys
import threading
from pathlib import Path

from algoverse.diagnostics import format_location

from . import runtime_js_trace
from .processes import kill_tree, spawn
from .tools import which

_SYNTAX_AT = re.compile(r"^(?P<file>.+):(?P<line>\d+)(?::(?P<col>\d+))?\s*$")


def find_node() -> str | None:
    return which("node", env_var="ALGOVERSE_NODE")


def _stderr(msg: str) -> None:
    try:
        sys.stderr.write(f"algoverse: {msg}\n")
    except Exception:  # noqa: BLE001
        pass


def syntax_check(node: str, script: Path) -> tuple[bool, list[str]]:
    """Run ``node --check``. The file is not executed."""
    proc = subprocess.run(
        [node, "--check", str(script)],
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode == 0:
        return True, []
    text = (proc.stderr or proc.stdout or "").strip() or "SyntaxError"
    return False, _parse_node_syntax(str(script), text)


def _parse_node_syntax(script: str, blob: str) -> list[str]:
    lines = blob.splitlines()
    filename, lineno, col, src = script, None, None, None
    msg = "SyntaxError"
    for i, line in enumerate(lines):
        m = _SYNTAX_AT.match(line.strip())
        if m:
            filename = m.group("file") or script
            lineno = int(m.group("line"))
            col = int(m.group("col")) if m.group("col") else None
            if i + 1 < len(lines):
                nxt = lines[i + 1]
                if nxt.strip() and not nxt.strip().startswith("SyntaxError"):
                    src = nxt
            continue
        if "SyntaxError" in line or line.startswith("Error"):
            msg = line.strip()
    out = [f"ERROR {msg}", *format_location(filename, lineno, src, col)]
    out.append("  confirmed (observed): syntax error; the file was not imported or executed")
    return out


def _pump(src, dest) -> None:
    """Copy a child stream onto the current stdout or stderr, including a tee."""
    buf = getattr(dest, "buffer", None)
    while True:
        chunk = src.read(4096)
        if not chunk:
            break
        if buf is not None:
            buf.write(chunk)
            buf.flush()
        else:
            dest.write(chunk.decode("utf-8", "replace"))
            dest.flush()


def run_javascript(
    script: Path,
    argv: list[str],
    *,
    save: str | None,
    open_browser: bool,
    lang: str = "javascript",
    adapter: str = "algoverse-javascript",
    source_entry: Path | None = None,
    source_map: Path | None = None,
    stdin_path: Path | None = None,
) -> int:
    node = find_node()
    if not node:
        _stderr("ERROR toolchain missing: node is not on PATH")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    ok, report = syntax_check(node, script)
    if not ok:
        for line in report:
            _stderr(line)
        return 1
    tracer = runtime_js_trace()
    if not tracer.is_file():
        _stderr(f"ERROR JavaScript tracer is not packaged: {tracer}")
        return 2
    tmp = None
    if save:
        out = Path(save)
    else:
        import tempfile
        fd, name = tempfile.mkstemp(prefix="algoverse-", suffix=".avtrace")
        os.close(fd)
        tmp = Path(name)
        out = tmp
    cmd = [node, str(tracer), "--out", str(out), "--lang", lang, "--adapter", adapter]
    if source_entry is not None:
        cmd.extend(["--entry", str(source_entry)])
    if source_map is not None:
        cmd.extend(["--map", str(source_map)])
    cmd.extend(["--", str(script), *argv])
    try:
        stdin_fh = open(stdin_path, "rb") if stdin_path is not None else None
        proc = None
        try:
            proc = spawn(cmd, stdin=stdin_fh, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            threads = [
                threading.Thread(target=_pump, args=(proc.stdout, sys.stdout), daemon=True),
                threading.Thread(target=_pump, args=(proc.stderr, sys.stderr), daemon=True),
            ]
            for thread in threads:
                thread.start()
            code = proc.wait()
            for thread in threads:
                thread.join()
        finally:
            if proc is not None and proc.poll() is None:  # interrupted
                kill_tree(proc)
            if stdin_fh is not None:
                stdin_fh.close()
        if open_browser and out.is_file():
            try:
                from algoverse.cli import cmd_open
                cmd_open(str(out), out=None, open_browser=True, theme="dark", print_uri=False)
            except Exception as exc:  # noqa: BLE001
                _stderr(f"WARNING could not open Studio: {exc}")
        return int(code or 0)
    finally:
        if tmp is not None:
            try:
                tmp.unlink()
            except OSError:
                pass
