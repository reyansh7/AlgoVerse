"""TypeScript IR v1 adapter: tsc (confirmed compile diagnostics) + JS inspector tracing with source maps."""
from __future__ import annotations

import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from algoverse.diagnostics import format_location

from .javascript import run_javascript
from .tools import which

_TSC_ERR = re.compile(
    r"^(?P<file>.+)\((?P<line>\d+),(?P<col>\d+)\):\s+(?P<kind>error|warning)\s+(?P<code>TS\d+):\s+(?P<msg>.*)$"
)


def find_tsc() -> str | None:
    return which("tsc", env_var="ALGOVERSE_TSC")


def _stderr(msg: str) -> None:
    try:
        sys.stderr.write(f"algoverse: {msg}\n")
    except Exception:  # noqa: BLE001
        pass


def compile_report(script: Path, blob: str) -> list[str]:
    lines: list[str] = []
    src_lines = script.read_text(encoding="utf-8", errors="replace").splitlines()
    found = False
    for raw in blob.splitlines():
        m = _TSC_ERR.match(raw.strip())
        if not m:
            continue
        if m.group("kind") != "error":
            continue
        found = True
        lineno = int(m.group("line"))
        col = int(m.group("col"))
        text = src_lines[lineno - 1] if 0 < lineno <= len(src_lines) else None
        msg = f"{m.group('code')}: {m.group('msg')}"
        lines.append(f"ERROR compile error: {msg}")
        lines.extend(format_location(m.group("file"), lineno, text, col))
        lines.append("  confirmed (observed): the source could not be compiled; it was not imported or executed")
    if not found:
        lines.append(f"ERROR compile error: {blob.strip() or 'tsc failed'}")
        lines.append(f'  File "{script}"')
        lines.append("  confirmed (observed): the source could not be compiled; it was not imported or executed")
    return lines


def emit_js(tsc: str, script: Path, outdir: Path) -> tuple[int, str]:
    cmd = [
        tsc,
        "--pretty", "false",
        "--sourceMap",
        "--target", "es2019",
        "--module", "commonjs",
        "--esModuleInterop",
        "--strict", "false",
        "--outDir", str(outdir),
        str(script),
    ]
    proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def run_typescript(script: Path, argv: list[str], *, save: str | None, open_browser: bool, stdin_path: Path | None = None) -> int:
    tsc = find_tsc()
    if not tsc:
        _stderr("ERROR toolchain missing: tsc is not on PATH (install a user-level TypeScript compiler and set ALGOVERSE_TSC or ALGOVERSE_TOOLCHAIN_DIR, or add tsc to PATH)")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    tmp = Path(tempfile.mkdtemp(prefix="algoverse-tsc-"))
    try:
        rc, log = emit_js(tsc, script, tmp)
        if rc != 0:
            for line in compile_report(script, log):
                _stderr(line)
            return 1
        # tsc writes <stem>.js next to the file's basename inside outDir.
        js = tmp / (script.stem + ".js")
        if not js.is_file():
            # sometimes tsc nests by path components
            matches = list(tmp.rglob(script.stem + ".js"))
            if not matches:
                _stderr(f"ERROR tsc produced no JavaScript output in {tmp}")
                return 2
            js = matches[0]
        smap = js.with_suffix(".js.map")
        return run_javascript(
            js,
            argv,
            save=save,
            open_browser=open_browser,
            lang="typescript",
            adapter="algoverse-typescript",
            source_entry=script,
            source_map=smap if smap.is_file() else None,
            stdin_path=stdin_path,
        )
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
