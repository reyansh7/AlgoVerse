"""Java IR v1 adapter: javac -g, then real JDI (JDWP) tracing."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from algoverse.diagnostics import format_location

from .tools import which

_JAVAC_ERROR = re.compile(
    r"^(?P<file>.+\.java):(?P<line>\d+)(?::(?P<col>\d+))?:\s*error:\s*(?P<msg>.+)$"
)
_CLASS = re.compile(r"(?:public\s+)?(?:final\s+)?class\s+(?P<name>[A-Za-z_][A-Za-z0-9_]*)")
_MAIN = re.compile(r"public\s+static\s+void\s+main\s*\(")


def find_javac() -> str | None:
    return which("javac", env_var="ALGOVERSE_JAVAC")


def find_java() -> str | None:
    pinned = which("java", env_var="ALGOVERSE_JAVA")
    javac = find_javac()
    if javac:
        sibling = Path(javac).with_name("java.exe" if os.name == "nt" else "java")
        if sibling.is_file():
            return str(sibling)
    return pinned


def runtime_java_trace() -> Path:
    return Path(__file__).resolve().parent / "runtime" / "JavaTrace.java"


def _stderr(msg: str) -> None:
    try:
        sys.stderr.write(f"algoverse: {msg}\n")
    except Exception:  # noqa: BLE001
        pass


def parse_compile_errors(script: Path, blob: str) -> list[str]:
    matches: list[re.Match[str]] = []
    for line in blob.splitlines():
        m = _JAVAC_ERROR.match(line.strip())
        if m:
            matches.append(m)
    if not matches:
        msg = blob.strip().splitlines()[0][:300] if blob.strip() else "compile error"
        out = [f"ERROR compile error: {msg}", *format_location(str(script), None, None, None)]
        out.append("  confirmed (observed): compile error; the file was not executed")
        return out
    m = matches[0]
    filename = m.group("file") or str(script)
    path = Path(filename)
    if not path.is_file():
        cand = script.parent / path.name
        if cand.is_file():
            path = cand
            filename = str(cand)
    lineno = int(m.group("line"))
    col = int(m.group("col")) if m.group("col") else None
    msg = m.group("msg").strip()
    src = None
    try:
        rows = path.read_text(encoding="utf-8", errors="replace").splitlines()
        if 1 <= lineno <= len(rows):
            src = rows[lineno - 1]
    except OSError:
        src = None
    out = [f"ERROR compile error: {msg}", *format_location(str(path), lineno, src, col)]
    out.append("  confirmed (observed): compile error; the file was not executed")
    return out


def detect_main_class(script: Path) -> str | None:
    text = script.read_text(encoding="utf-8", errors="replace")
    # Prefer the class that actually declares main.
    last_class = None
    for line in text.splitlines():
        cm = _CLASS.search(line)
        if cm:
            last_class = cm.group("name")
        if _MAIN.search(line) and last_class:
            return last_class
    return last_class


def compile_java(javac: str, script: Path, out_dir: Path) -> tuple[str | None, list[str]]:
    from .compile_cache import cached_classes, lone_source

    errors: list[str] = []

    def build(dest: Path) -> bool:
        cmd = [javac, "-g", "-d", str(dest), script.name]
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True, cwd=str(script.resolve().parent))
        if proc.returncode != 0:
            blob = (proc.stderr or proc.stdout or "").strip() or "compile failed"
            errors.extend(parse_compile_errors(script, blob))
            return False
        return True

    if not lone_source(script, ".java"):
        ok = build(out_dir)
    else:
        ok, _hit = cached_classes(javac, script, out_dir, std="java", flags=("-g",), build=build)
    if not ok:
        return None, errors or ["ERROR compile error: compile failed"]
    main = detect_main_class(script)
    if not main:
        return None, [
            "ERROR compile error: no class with public static void main was found",
            *format_location(str(script), None, None, None),
            "  confirmed (observed): compile error; the file was not executed",
        ]
    return main, []


def compile_tracer(javac: str, src: Path, out_dir: Path) -> Path | None:
    if not src.is_file():
        return None
    cmd = [javac, "--add-modules", "jdk.jdi", "-g", "-d", str(out_dir), str(src)]
    proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
    if proc.returncode != 0 or not (out_dir / "JavaTrace.class").is_file():
        _stderr("ERROR could not compile the JDI tracer")
        if proc.stderr:
            _stderr(proc.stderr.strip().splitlines()[0][:300])
        return None
    return out_dir


def run_java(script: Path, argv: list[str], *, save: str | None, open_browser: bool, stdin_path: Path | None = None) -> int:
    javac = find_javac()
    java = find_java()
    if not javac or not java:
        missing = "javac" if not javac else "java"
        _stderr(f"ERROR toolchain missing: {missing} is not on PATH")
        _stderr("  confirmed (observed): compile/toolchain; the file was not executed")
        return 2
    tracer_src = runtime_java_trace()
    if not tracer_src.is_file():
        _stderr(f"ERROR Java tracer is not packaged: {tracer_src}")
        return 2
    tmp = None
    if save:
        out = Path(save)
    else:
        fd, name = tempfile.mkstemp(prefix="algoverse-", suffix=".avtrace")
        os.close(fd)
        tmp = Path(name)
        out = tmp
    work = Path(tempfile.mkdtemp(prefix="algoverse-java-"))
    try:
        classes = work / "classes"
        tracer_out = work / "tracer"
        classes.mkdir()
        tracer_out.mkdir()
        main, errors = compile_java(javac, script, classes)
        if main is None:
            for line in errors:
                _stderr(line)
            return 1
        if compile_tracer(javac, tracer_src, tracer_out) is None:
            return 2
        cmd = [
            java, "--add-modules", "jdk.jdi",
            "-cp", str(tracer_out),
            "JavaTrace",
            "--out", str(out),
            "--source", str(script.resolve()),
            "--main", main,
            "--cp", str(classes),
        ]
        interactive = stdin_path is None and sys.stdin is not None and sys.stdin.isatty()
        if stdin_path is not None:
            cmd.extend(["--stdin", str(stdin_path.resolve())])
        elif interactive:
            cmd.append("--interactive")
        cmd.extend(["--", *argv])
        # A terminal stays attached so prompts and answers are live. A file or
        # pipe is captured and printed after the debuggee exits.
        proc = subprocess.run(cmd, check=False, stdout=None if interactive else subprocess.PIPE)
        if proc.stdout:
            sys.stdout.buffer.write(proc.stdout)
            sys.stdout.buffer.flush()
        if open_browser and out.is_file():
            try:
                from algoverse.cli import cmd_open
                cmd_open(str(out), out=None, open_browser=True, theme="dark")
            except Exception as exc:  # noqa: BLE001
                _stderr(f"WARNING could not open Studio: {exc}")
        return int(proc.returncode or 0)
    finally:
        if tmp is not None:
            try:
                tmp.unlink()
            except OSError:
                pass
        try:
            shutil.rmtree(work, ignore_errors=True)
        except OSError:
            pass
