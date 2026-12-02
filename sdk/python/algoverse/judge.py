"""Compare a program's stdout with expected output.

This is the test-case harness. It does not trace. ``algoverse run --input``
traces through the language adapters; ``algoverse test`` uses this module to
run cases the way a contest runner does: real stdin, real stdout, a timeout,
and a bounded capture.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

MAX_OUTPUT = 256_000

_UNTRACED = {"python", "javascript", "typescript", "c", "cpp", "go", "java", "rust", "csharp"}


def normalize(text: str) -> str:
    """Contest-style comparison: strip trailing whitespace, ignore a final blank line."""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    lines = [line.rstrip() for line in lines]
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines)


def compare_output(actual: str, expected: str) -> bool:
    return normalize(actual) == normalize(expected)


def load_cases(path: Path) -> list[dict[str, str]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    raw = data["cases"] if isinstance(data, dict) else data
    if not isinstance(raw, list) or not raw:
        raise ValueError("cases file needs a non-empty 'cases' list")
    cases: list[dict[str, str]] = []
    for i, item in enumerate(raw, start=1):
        if not isinstance(item, dict) or "input" not in item or "output" not in item:
            raise ValueError(f"case {i} needs input and output strings")
        cases.append({
            "name": str(item.get("name") or f"case {i}"),
            "input": str(item["input"]),
            "output": str(item["output"]),
        })
    return cases


def _cap(text: str) -> tuple[str, bool]:
    if len(text) <= MAX_OUTPUT:
        return text, False
    return text[:MAX_OUTPUT], True


def _compiled(script: Path, stdin: str, timeout: float, lang: str, build, env: dict | None = None):
    import shutil
    work = Path(tempfile.mkdtemp(prefix="algoverse-judge-"))
    try:
        exe, errors = build(work)
        if exe is None:
            return {"status": "compile", "lang": lang, "exit": 1, "stdout": "", "stderr": "\n".join(errors), "truncated": False}
        return subprocess.run(
            [str(exe)], input=stdin.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, check=False, env=env,
        )
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _java(script: Path, stdin: str, timeout: float, javac: str, java: str):
    import shutil
    from .adapters.java import compile_java
    work = Path(tempfile.mkdtemp(prefix="algoverse-judge-"))
    try:
        classes = work / "classes"
        classes.mkdir()
        main, errors = compile_java(javac, script, classes)
        if main is None:
            return {"status": "compile", "lang": "java", "exit": 1, "stdout": "", "stderr": "\n".join(errors), "truncated": False}
        return subprocess.run(
            [java, "-cp", str(classes), main], input=stdin.encode("utf-8"),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, check=False,
        )
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _typescript(script: Path, stdin: str, timeout: float, tsc: str):
    import shutil
    from .adapters.javascript import find_node
    from .adapters.typescript import emit_js
    node = find_node()
    if not node:
        return {"status": "error", "lang": "typescript", "exit": None, "stdout": "", "stderr": "node was not found", "truncated": False}
    work = Path(tempfile.mkdtemp(prefix="algoverse-judge-"))
    try:
        rc, log = emit_js(tsc, script, work)
        if rc != 0:
            return {"status": "compile", "lang": "typescript", "exit": 1, "stdout": "", "stderr": log, "truncated": False}
        js = work / (script.stem + ".js")
        if not js.is_file():
            matches = list(work.rglob(script.stem + ".js"))
            if not matches:
                return {"status": "compile", "lang": "typescript", "exit": 1, "stdout": "", "stderr": "tsc produced no JavaScript", "truncated": False}
            js = matches[0]
        return subprocess.run(
            [node, str(js)], input=stdin.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, check=False,
        )
    finally:
        shutil.rmtree(work, ignore_errors=True)


def run_untraced(script: Path, stdin: str, *, timeout: float) -> dict:
    """Run ``script`` once without a debugger. Returns exit, stdout, stderr, status."""
    from .adapters.detect import detect_language

    lang = detect_language(script)
    if lang not in _UNTRACED:
        return {"status": "unsupported", "lang": lang or "unknown", "exit": None, "stdout": "", "stderr": "", "truncated": False}
    try:
        if lang == "python":
            proc = subprocess.run(
                [sys.executable, str(script)],
                input=stdin.encode("utf-8"),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=timeout,
                check=False,
            )
        elif lang == "javascript":
            from .adapters.javascript import find_node
            node = find_node()
            if not node:
                return {"status": "error", "lang": lang, "exit": None, "stdout": "", "stderr": "node was not found", "truncated": False}
            proc = subprocess.run(
                [node, str(script)],
                input=stdin.encode("utf-8"),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=timeout,
                check=False,
            )
        elif lang in {"c", "cpp"}:
            from .adapters.c import compile_c, find_cc
            from .adapters.cpp import find_cxx
            compiler = find_cxx() if lang == "cpp" else find_cc()
            if not compiler:
                return {"status": "error", "lang": lang, "exit": None, "stdout": "", "stderr": "compiler was not found", "truncated": False}
            work = Path(tempfile.mkdtemp(prefix="algoverse-judge-"))
            try:
                std = "c++14" if lang == "cpp" else "c11"
                exe, errors = compile_c(compiler, script, work, std=std)
                if exe is None:
                    return {"status": "compile", "lang": lang, "exit": 1, "stdout": "", "stderr": "\n".join(errors), "truncated": False}
                proc = subprocess.run(
                    [str(exe)],
                    input=stdin.encode("utf-8"),
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=timeout,
                    check=False,
                    cwd=str(work),
                )
            finally:
                import shutil
                shutil.rmtree(work, ignore_errors=True)
        elif lang == "go":
            from .adapters.go import compile_go, find_go
            go = find_go()
            if not go:
                return {"status": "error", "lang": lang, "exit": None, "stdout": "", "stderr": "go was not found", "truncated": False}
            proc = _compiled(script, stdin, timeout, lang, lambda work: compile_go(go, script, work))
            if isinstance(proc, dict):
                return proc
        elif lang == "java":
            from .adapters.java import compile_java, find_java, find_javac
            javac, java = find_javac(), find_java()
            if not javac or not java:
                return {"status": "error", "lang": lang, "exit": None, "stdout": "", "stderr": "javac or java was not found", "truncated": False}
            proc = _java(script, stdin, timeout, javac, java)
            if isinstance(proc, dict):
                return proc
        elif lang == "rust":
            from .adapters.rust import compile_rust, find_rustc
            rustc = find_rustc()
            if not rustc:
                return {"status": "error", "lang": lang, "exit": None, "stdout": "", "stderr": "rustc was not found", "truncated": False}
            proc = _compiled(script, stdin, timeout, lang, lambda work: compile_rust(rustc, script, work))
            if isinstance(proc, dict):
                return proc
        elif lang == "csharp":
            from .adapters.csharp import compile_csharp, dotnet_env, find_dotnet
            dotnet = find_dotnet()
            if not dotnet:
                return {"status": "error", "lang": lang, "exit": None, "stdout": "", "stderr": "dotnet was not found", "truncated": False}
            proc = _compiled(script, stdin, timeout, lang, lambda work: compile_csharp(dotnet, script, work), env=dotnet_env())
            if isinstance(proc, dict):
                return proc
        else:
            from .adapters.typescript import emit_js, find_tsc
            tsc = find_tsc()
            if not tsc:
                return {"status": "error", "lang": lang, "exit": None, "stdout": "", "stderr": "tsc was not found", "truncated": False}
            proc = _typescript(script, stdin, timeout, tsc)
            if isinstance(proc, dict):
                return proc
    except subprocess.TimeoutExpired as exc:
        out = (exc.stdout or b"").decode("utf-8", "replace") if isinstance(exc.stdout, bytes) else ""
        text, truncated = _cap(out)
        return {"status": "timeout", "lang": lang, "exit": None, "stdout": text, "stderr": "", "truncated": truncated}
    out, truncated = _cap(proc.stdout.decode("utf-8", "replace"))
    err, err_cut = _cap(proc.stderr.decode("utf-8", "replace"))
    return {
        "status": "ok",
        "lang": lang,
        "exit": int(proc.returncode),
        "stdout": out,
        "stderr": err,
        "truncated": truncated or err_cut,
    }
