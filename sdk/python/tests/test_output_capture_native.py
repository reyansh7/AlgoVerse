"""C++ and Java recordings keep the program's stdout and stderr; the terminal and exit status are unchanged."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.java import find_java, find_javac

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "adapters" / "conformance"))
import check as conformance  # noqa: E402

CPP = """#include <cstdio>
#include <iostream>
int sq(int x) { return x * x; }
int main() {
    int a = sq(7);
    std::cout << "out " << a << std::endl;
    std::cerr << "err " << a << std::endl;
    std::printf("tail");
    return 3;
}
"""

JAVA = """public class Io {
    static int sq(int x) { return x * x; }
    public static void main(String[] args) {
        int a = sq(7);
        System.out.println("out " + a);
        System.err.println("err " + a);
        System.out.print("tail");
        System.exit(4);
    }
}
"""


def _run(script: Path, rec: Path) -> subprocess.CompletedProcess:
    env = {**os.environ, "PYTHONPATH": str(REPO / "sdk" / "python"), "ALGOVERSE_OPEN": "0"}
    return subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", str(rec), str(script)],
        capture_output=True, timeout=120, cwd=str(script.parent), env=env,
    )


def _rows(rec: Path) -> list[dict]:
    return [json.loads(x) for x in rec.read_text(encoding="utf-8").splitlines() if x.strip()]


def _lf(text: str) -> str:
    return text.replace("\r\n", "\n")


def _check(tmp_path: Path, name: str, source: str, status: int, tail: str) -> None:
    script = tmp_path / name
    script.write_text(source, encoding="ascii")
    rec = tmp_path / (name + ".avtrace")
    proc = _run(script, rec)
    assert proc.returncode == status, proc.stderr.decode("utf-8", "replace")
    assert _lf(proc.stdout.decode("utf-8", "replace")) == f"out 49\n{tail}"
    assert "err 49" in _lf(proc.stderr.decode("utf-8", "replace"))
    rows = _rows(rec)
    seqs = [r["seq"] for r in rows]
    assert seqs == list(range(len(rows)))  # contiguous, so the stream reader accepts it
    io = {r["stream"]: r for r in rows if r["k"] == "x-io"}
    assert _lf(io["stdout"]["text"]) == f"out 49\n{tail}"
    assert _lf(io["stderr"]["text"]) == "err 49\n"
    assert all(r["p"] == "observed" for r in io.values())
    end = rows[-1]
    assert end["k"] == "session.end" and end["complete"] is True and end["events"] == len(rows)
    assert max(r["seq"] for r in io.values()) < end["seq"]
    assert conformance.check_common(conformance.load_events(rec)) == []


@pytest.mark.skipif(find_cxx() is None or find_gdb() is None, reason="g++/c++ or gdb is not on PATH")
def test_cpp_records_output_and_leaves_the_terminal_and_exit_status_alone(tmp_path):
    _check(tmp_path, "io.cpp", CPP, 3, "tail")


@pytest.mark.skipif(find_javac() is None or find_java() is None, reason="javac or java is not on PATH")
def test_java_records_output_and_leaves_the_terminal_and_exit_status_alone(tmp_path):
    _check(tmp_path, "Io.java", JAVA, 4, "tail")
