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

from .cxx_budget import Limits
from .processes import kill_tree, spawn
from .tools import which

_JAVAC_ERROR = re.compile(
    r"^(?P<file>.+\.java):(?P<line>\d+)(?::(?P<col>\d+))?:\s*error:\s*(?P<msg>.+)$"
)
# Comments, text blocks, strings and chars: braces inside them are not scopes.
_NOISE = re.compile(
    r'//[^\n]*|/\*.*?\*/'
    r'|""".*?"""'
    r'|"(?:\\.|[^"\\\n])*"'
    r"|'(?:\\.|[^'\\\n])+'",
    re.S,
)
_PACKAGE = re.compile(r"^\s*package\s+([\w.]+)\s*;", re.M)
_SCOPE = re.compile(
    r"(?<![\w.$])(?:class|interface|enum|record)\s+(?P<name>[A-Za-z_$][\w$]*)"
    r"|[{}]"
    r"|(?<![\w$])static\s+(?:(?:public|final|synchronized|strictfp)\s+)*void\s+main\s*\("
)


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
    """Binary name of the class that declares ``static void main``.

    Scopes are followed by braces, so a nested class declared above ``main``
    does not take its place. A nested owner is ``Outer$Inner``; a package is
    prefixed. Without a ``main``, the first top-level class is returned so the
    launcher reports what is missing.
    """
    text = _NOISE.sub(" ", script.read_text(encoding="utf-8", errors="replace"))
    package = _PACKAGE.search(text)
    prefix = f"{package.group(1)}." if package else ""
    scopes: list[str | None] = []
    pending: str | None = None
    first: str | None = None
    found: list[str] = []
    for tok in _SCOPE.finditer(text):
        if tok.group("name"):
            pending = tok.group("name")
            if first is None and not scopes:
                first = pending
        elif tok.group(0) == "{":
            scopes.append(pending)
            pending = None
        elif tok.group(0) == "}":
            if scopes:
                scopes.pop()
        else:
            owner = "$".join(name for name in scopes if name)
            if owner:
                found.append(owner)
    if found:
        # The outermost owner is the program; a nested main is usually a helper.
        return prefix + min(found, key=lambda name: name.count("$"))
    return prefix + first if first else None


_MAIN_METHOD = re.compile(r"\bvoid\s+main\s*\(")


def compile_java(javac: str, script: Path, out_dir: Path) -> tuple[str | None, list[str]]:
    from .compile_cache import cached_classes, lone_source

    errors: list[str] = []

    def build(dest: Path) -> bool:
        # "./": a file named "-x" or "@args" is a file, not a compiler option or an argument file.
        cmd = [javac, "-g", "-d", str(dest), "./" + script.name]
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
    if not main or not _MAIN_METHOD.search(script.read_text(encoding="utf-8", errors="replace")):
        return None, [
            "ERROR compile error: no main method was found; add a main that calls your methods with the inputs you want to see",
            *format_location(str(script), None, None, None),
            "  confirmed (observed): compile error; the file was not executed",
        ]
    return main, []


def compile_tracer(javac: str, src: Path, out_dir: Path) -> Path | None:
    from .compile_cache import cached_classes

    if not src.is_file():
        return None
    errors: list[str] = []

    def build(dest: Path) -> bool:
        cmd = [javac, "--add-modules", "jdk.jdi", "-g", "-d", str(dest), str(src)]
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
        errors.append(proc.stderr or "")
        return proc.returncode == 0 and (dest / "JavaTrace.class").is_file()

    ok, _hit = cached_classes(javac, src, out_dir, std="java-tracer", flags=("-g",), build=build)
    if not ok:
        _stderr("ERROR could not compile the JDI tracer")
        if errors and errors[-1].strip():
            _stderr(errors[-1].strip().splitlines()[0][:300])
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
        from . import stdin_is_console

        interactive = stdin_path is None and stdin_is_console()
        budget = os.environ.get("ALGOVERSE_RUN_TIMEOUT")
        if budget:
            cmd.extend(["--timeout-s", budget])
        record = Limits.from_environment().record
        if record is not None:
            cmd.extend(["--record-s", repr(record)])
        if stdin_path is not None:
            cmd.extend(["--stdin", str(stdin_path.resolve())])
        elif interactive:
            cmd.append("--interactive")
        cmd.extend(["--", *argv])
        # A terminal stays attached so prompts and answers are live. A file or
        # pipe is captured and printed after the debuggee exits.
        proc = spawn(cmd, stdout=None if interactive else subprocess.PIPE, stderr=None if interactive else subprocess.PIPE)
        try:
            output, errput = proc.communicate()
        finally:
            if proc.poll() is None:  # interrupted
                kill_tree(proc)
        from ..ir.output import OutputCapture, splice_into_file

        captured = OutputCapture()
        if output:
            sys.stdout.buffer.write(output)
            sys.stdout.buffer.flush()
            captured.feed("stdout", output)
        if errput:
            sys.stderr.flush()
            sys.stderr.buffer.write(errput)
            sys.stderr.buffer.flush()
            captured.feed("stderr", errput)
        if out.is_file():
            # A run on a live terminal writes straight to it, so there is no copy to keep; say so.
            note = ("output_not_captured", "The program ran on an interactive terminal, so its output was not copied into the recording.") if interactive else None
            splice_into_file(out, captured, note=note)
        if open_browser and out.is_file():
            try:
                from algoverse.cli import cmd_open
                cmd_open(str(out), out=None, open_browser=True, theme="dark", print_uri=False)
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
