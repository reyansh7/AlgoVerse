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

_UNTRACED = {"python", "javascript", "c", "cpp"}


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
        else:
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
