"""A loop written on one line must not be recorded as if it ran once.

Python, Java and C++ record every iteration. The GDB adapter stops once per line, so
it also stops at the backward jumps of such a loop.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.java import find_javac

SDK = Path(__file__).resolve().parents[1]

PYTHON = """def f(xs):
    t = 0
    for x in xs: t += x
    while t > 3: t -= 3
    return t
print(f([1, 2, 3, 4]))
"""

JAVA = """public class Main {
  static int f(int[] xs) {
    int t = 0;
    for (int x : xs) t += x;
    while (t > 3) { t -= 3; }
    return t;
  }
  public static void main(String[] a) { System.out.println(f(new int[]{1, 2, 3, 4})); }
}
"""

CPP = """#include <iostream>
int main() {
  int t = 0;
  for (int i = 1; i <= 4; i++) t += i;
  std::cout << t << std::endl;
}
"""

EVERY_VALUE = [0, 1, 3, 6, 10, 7, 4, 1]


def record(tmp_path: Path, name: str, source: str) -> list[dict]:
    path = tmp_path / name
    path.write_text(source, encoding="utf-8")
    out = tmp_path / "run.avtrace"
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0"}
    subprocess.run([sys.executable, "-m", "algoverse", "run", str(path), "--no-open", "--save", str(out)],
                   check=True, env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=600)
    return [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines() if line]


def stored(events: list[dict], name: str) -> list:
    return [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == name]


def test_python_records_every_iteration(tmp_path: Path) -> None:
    events = record(tmp_path, "one.py", PYTHON)
    assert stored(events, "t") == EVERY_VALUE
    assert stored(events, "x") == [1, 2, 3, 4]
    assert events[-1]["complete"] is True


@pytest.mark.skipif(not find_javac(), reason="javac not found")
def test_java_records_every_iteration(tmp_path: Path) -> None:
    events = record(tmp_path, "Main.java", JAVA)
    assert stored(events, "t") == EVERY_VALUE
    assert stored(events, "x") == [1, 2, 3, 4]
    assert events[-1]["complete"] is True


@pytest.mark.skipif(not find_javac(), reason="javac not found")
def test_a_long_java_one_line_loop_stops_stepping_and_says_so(tmp_path: Path) -> None:
    source = JAVA.replace("new int[]{1, 2, 3, 4}", "new int[100000]")
    events = record(tmp_path, "Main.java", source)
    assert any(e["k"] == "gap" and "one line" in e.get("detail", "") for e in events)
    assert events[-1]["complete"] is False


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="g++ and gdb not found")
def test_cpp_records_every_iteration(tmp_path: Path) -> None:
    events = record(tmp_path, "main.cpp", CPP)
    # A C++ local is "none" until a line has written it.
    values = [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "t" and e["v"]["t"] == "int"]
    assert values == [0, 1, 3, 6, 10]
    assert events[-1]["complete"] is True
