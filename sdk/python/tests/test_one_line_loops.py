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


# A variable scoped to the body of a one-line loop is gone at the stop the turn is read
# at: its values cannot be followed, so none is shown and the recording says so.
CPP_INNER = """#include <iostream>
#include <vector>
int main() {
  std::vector<int> v{1, 2, 3, 4};
  int t = 0;
  for (int i = 0; i < 4; i++) t += v[i];
  for (int i = 0; i < 4; i++) { int y = i * 10 + 1; t += y; }
  std::cout << t << std::endl;
}
"""


@pytest.mark.parametrize("line,names", [
    ("for (int x : v) t += x;", set()),  # the range-for variable itself is read at the jump back
    ("for (int x : v) { int twice = x * 2; t += twice; }", {"twice"}),
    ("for (int i = 0; i < 4; i++) { int y = i * 10 + 1; t += y; }", {"y"}),
    ("while (p) { Node* next = p->next; delete p; p = next; }", {"next"}),
    ("for (int i = 0; i < n; i++) { long long a = i, b = 2; t += a + b; }", {"a", "b"}),
    ("for (int i = 0; i < n; i++) t += i;", set()),
    ("for (int i = 0; i < n; i++) { if (i) t += i; else t = std::max(t, i); }", set()),
    ('for (int i = 0; i < n; i++) { puts("int z = 1;"); return i; }', set()),
    ("int y = 0;", set()),
])
def test_the_names_a_one_line_loop_declares_inside_itself(line, names):
    from algoverse.adapters.cxx_loops import inner_names

    assert inner_names(line) == names


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="g++ and gdb not found")
def test_cpp_says_what_it_cannot_follow_inside_a_one_line_loop(tmp_path: Path) -> None:
    events = record(tmp_path, "main.cpp", CPP_INNER)
    assert stored(events, "y") == []
    assert [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "t" and e["v"]["t"] == "int"][-1] == 74
    assert any(e["k"] == "gap" and "declared inside a loop" in e.get("detail", "") for e in events)
    assert events[-1]["complete"] is False


RANGE_FOR = """#include <iostream>
#include <vector>
int main() {
  std::vector<int> v{5, 6, 7};
  std::vector<int> none;
  int a[] = {1, 2, 3, 4};
  int t = 0;
  for (int x : a) t += x;
  for (auto& y : v) y *= 2;
  for (const int z : none) t += z;
  for (int w : v) { t += w; }
  std::cout << t << std::endl;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="g++ and gdb not found")
def test_cpp_records_every_value_of_the_variable_of_a_one_line_range_for(tmp_path: Path) -> None:
    """The variable is bound inside the body: the first stop precedes it and the last test follows it."""
    events = record(tmp_path, "main.cpp", RANGE_FOR)

    def ints(name: str) -> list:
        return [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == name and e["v"]["t"] == "int"]

    assert ints("x") == [1, 2, 3, 4]
    assert ints("w") == [10, 12, 14]
    assert ints("z") == []  # an empty range binds nothing
    assert ints("y") == [10, 12, 14]  # read at the end of each turn, after the body doubled it
    assert events[-1]["complete"] is True


RANGE_FOR_SHAPES = {
    "two": "for (int a : v) s += a; for (int b : w) s += b;",
    "nested": "for (int i = 0; i < 2; i++) for (int a : v) s += a;",
    "break": "for (int a : v) { if (a == 7) break; s += a; }",
}


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="g++ and gdb not found")
@pytest.mark.parametrize("shape", sorted(RANGE_FOR_SHAPES))
def test_a_range_for_whose_variable_cannot_be_read_for_every_turn_is_a_declared_gap(tmp_path: Path, shape: str) -> None:
    source = (
        "#include <iostream>\n#include <vector>\nint main() {\n  std::vector<int> v{5, 6, 7};\n"
        "  std::vector<int> w{8, 9};\n  int s = 0;\n  " + RANGE_FOR_SHAPES[shape] + "\n  std::cout << s << std::endl;\n}\n"
    )
    events = record(tmp_path, "main.cpp", source)
    assert any(e["k"] == "gap" and "range-for" in e.get("detail", "") for e in events)
    assert events[-1]["complete"] is False
