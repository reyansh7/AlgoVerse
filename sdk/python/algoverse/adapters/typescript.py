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
from .processes import check_batch_arguments
from .tools import which

_TSC_ERR = re.compile(
    r"^(?P<file>.+)\((?P<line>\d+),(?P<col>\d+)\):\s+(?P<kind>error|warning)\s+(?P<code>TS\d+):\s+(?P<msg>.*)$"
)
_RELATIVE_IMPORT = re.compile(r"""(?:\bfrom\s+|\bimport\s+|require\s*\(\s*|import\s*\(\s*)['"]\.""")
_TSC_FLAGS = (
    "--pretty", "false",
    "--sourceMap",
    "--target", "es2019",
    "--module", "commonjs",
    "--esModuleInterop",
    "--strict", "false",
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
    cmd = [tsc, *_TSC_FLAGS, "--outDir", str(outdir), str(script)]
    try:
        check_batch_arguments(cmd)  # tsc is tsc.cmd when npm installed it
    except OSError as exc:
        return 2, str(exc)
    proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
    if proc.returncode and "TS5112" in (proc.stdout or ""):
        # TypeScript 6+ refuses file arguments below a tsconfig.json without this.
        proc = subprocess.run([tsc, "--ignoreConfig", *cmd[1:]], check=False, capture_output=True, text=True)
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def _js_output(out_dir: Path, stem: str) -> Path | None:
    direct = out_dir / (stem + ".js")
    if direct.is_file():
        return direct
    matches = [p for p in out_dir.rglob(stem + ".js") if p.is_file()]
    return matches[0] if matches else None


def compile_typescript(tsc: str, script: Path, out_dir: Path) -> tuple[Path | None, list[str], bool]:
    """Compile one TypeScript file, reusing the emitted JavaScript when it is unchanged.

    A second ``.ts`` file in the same directory is not cached. A relative import
    is not cached, because that other file is not part of this source key.
    A failed compile is not stored.
    """
    from .compile_cache import cached_classes, lone_source

    errors: list[str] = []

    def build(dest: Path) -> bool:
        rc, log = emit_js(tsc, script, dest)
        if rc != 0 or _js_output(dest, script.stem) is None:
            errors.extend(compile_report(script, log))
            return False
        return True

    try:
        text = script.read_text(encoding="utf-8", errors="replace")
    except OSError:
        text = ""
    cacheable = lone_source(script, ".ts") and _RELATIVE_IMPORT.search(text) is None
    if cacheable:
        ok, hit = cached_classes(
            tsc,
            script,
            out_dir,
            std="typescript",
            flags=_TSC_FLAGS + (str(script.resolve()),),
            build=build,
        )
    else:
        ok, hit = build(out_dir), False
    js = _js_output(out_dir, script.stem)
    if not ok or js is None:
        return None, errors or ["ERROR compile error: tsc failed"], False
    return js, [], hit


def run_typescript(script: Path, argv: list[str], *, save: str | None, open_browser: bool, stdin_path: Path | None = None) -> int:
    tsc = find_tsc()
    if not tsc:
        _stderr("ERROR toolchain missing: tsc is not on PATH (install a user-level TypeScript compiler and set ALGOVERSE_TSC or ALGOVERSE_TOOLCHAIN_DIR, or add tsc to PATH)")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    tmp = Path(tempfile.mkdtemp(prefix="algoverse-tsc-"))
    try:
        js, errors, hit = compile_typescript(tsc, script, tmp)
        if hit:
            _stderr("Reused compiled TypeScript")
        if js is None:
            for line in errors:
                _stderr(line)
            return 1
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
