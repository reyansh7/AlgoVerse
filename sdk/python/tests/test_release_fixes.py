"""Regressions found by tracing unseen programs: each test is checked against ground truth."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
from collections import Counter
from pathlib import Path

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_objects import parse_members, split_fields
from algoverse.adapters.java import detect_main_class, find_javac

SDK = Path(__file__).resolve().parents[1]


def _run(tmp_path: Path, name: str, source: str, stdin: str | None = None):
    path = tmp_path / name
    path.write_text(textwrap.dedent(source), encoding="utf-8")
    out = tmp_path / "rec.avtrace"
    env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(SDK)}
    proc = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--save", str(out), str(path)],
        capture_output=True, text=True, timeout=240, env=env, cwd=tmp_path,
        **({"input": stdin} if stdin is not None else {"stdin": subprocess.DEVNULL}),
    )
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()] if out.is_file() else []
    return proc, events


def _entered(events):
    return Counter(e["fn"]["name"] for e in events if e["k"] == "frame.enter")


def _objects(events):
    return Counter(e["type"]["name"] for e in events if e["k"] == "obj.new" and e["type"]["kind"] == "object")


@pytest.mark.parametrize(("source", "expected"), [
    ("public class A { static class Node {} public static void main(String[] a) {} }", "A"),
    ("class Node {} public class Main { static public void main(String... a) {} }", "Main"),
    ('class A { String s = "class B { static void main("; public static void main(String[] a) {} }', "A"),
    ("package x.y; public class Main { public static void main(String[] a) {} }", "x.y.Main"),
    ("public class Outer { static class In { public static void main(String[] a) {} } }", "Outer$In"),
])
def test_java_main_class(tmp_path: Path, source: str, expected: str):
    path = tmp_path / "A.java"
    path.write_text(source, encoding="utf-8")
    assert detect_main_class(path) == expected


def test_cxx_struct_parsing():
    members = parse_members("type = struct Node {\n    int val;\n    Node *next;\n    Node *kid[2];\n    void f(int);\n}\n")
    assert members == [("val", "int", 0, ()), ("next", "Node", 1, ()), ("kid", "Node", 1, (2,))]  # last: array sizes
    assert split_fields('{val = 1, name = "a,b", next = 0x0, p = {x = 1, y = 2}}') == {
        "val": "1", "name": '"a,b"', "next": "0x0", "p": "{x = 1, y = 2}"}


@pytest.mark.skipif(find_cxx() is None or find_gdb() is None, reason="g++/gdb unavailable")
def test_cpp_recursion_in_return_pointer_tree_and_streams(tmp_path: Path):
    proc, events = _run(tmp_path, "t.cpp", """
        #include <iostream>
        struct Node { int val; Node* next; };
        int len(Node* p) {
            if (!p)
                return 0;
            return 1 + len(p->next);
        }
        int main() {
            Node* head = nullptr;
            for (int i = 0; i < 3; i++)
                head = new Node{i, head};
            std::cout << len(head) << std::endl;
            std::cerr << "note" << std::endl;
        }
    """)
    assert (proc.returncode, proc.stdout) == (0, "3\n"), proc.stderr
    assert "note" in proc.stderr
    assert _entered(events)["len"] == 4
    assert _objects(events)["Node"] == 3


@pytest.mark.skipif(find_javac() is None, reason="javac unavailable")
def test_java_recursion_and_user_objects_across_classes(tmp_path: Path):
    proc, events = _run(tmp_path, "Main.java", """
        class Solution {
            int len(Main.Node p) {
                if (p == null) return 0;
                return 1 + len(p.next);
            }
        }
        public class Main {
            static class Node { int val; Node next; Node(int v, Node n) { val = v; next = n; } }
            public static void main(String[] args) {
                Node head = null;
                for (int i = 0; i < 3; i++) head = new Node(i, head);
                System.out.println(new Solution().len(head));
                System.err.println("note");
            }
        }
    """)
    assert (proc.returncode, proc.stdout.strip()) == (0, "3"), proc.stderr
    assert "note" in proc.stderr
    assert _entered(events)["len"] == 4
    assert _objects(events)["Node"] == 3
    returned = [e["v"]["v"] for e in events if e["k"] == "frame.exit" and e.get("v", {}).get("t") == "int"]
    assert returned == [0, 1, 2, 3]
    assert events[-1]["complete"] is True


def test_run_keeps_stdout_for_the_program_and_skips_libraries(tmp_path: Path):
    site = tmp_path / "site-packages"
    site.mkdir()
    (site / "av_lib.py").write_text("class Box:\n    def __init__(self): self.v = 1\ndef make(): return Box()\n")
    proc, events = _run(tmp_path, "p.py", f"""
        import sys
        sys.path.insert(0, {str(site)!r})
        import av_lib
        box = av_lib.make()
        print(box.v)
    """)
    assert (proc.returncode, proc.stdout) == (0, "1\n"), proc.stderr
    assert set(_entered(events)) == {"<module>"}
    assert not _objects(events)


@pytest.mark.skipif(find_javac() is None, reason="javac unavailable")
def test_java_past_the_event_cap_finishes_and_says_so(tmp_path: Path):
    proc, events = _run(tmp_path, "Fib.java", """
        public class Fib {
            static int fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
            public static void main(String[] args) { System.out.println(fib(27)); }
        }
    """)
    assert (proc.returncode, proc.stdout.strip()) == (0, "196418"), proc.stderr
    assert events[-1]["complete"] is False
    assert any(e["k"] == "gap" and e["reason"] == "max_events" for e in events)


@pytest.mark.skipif(find_cxx() is None or find_gdb() is None, reason="g++/gdb unavailable")
def test_cpp_calls_made_from_inside_the_library_are_recorded(tmp_path: Path):
    proc, events = _run(tmp_path, "cb.cpp", """
        #include <algorithm>
        #include <functional>
        #include <iostream>
        #include <vector>
        int main() {
            std::function<int(int)> fact = [&](int n) {
                if (n <= 1)
                    return 1;
                return n * fact(n - 1);
            };
            int a = fact(4);
            int calls = 0;
            std::vector<int> v = {3, 1, 2};
            std::sort(v.begin(), v.end(), [&](int x, int y) {
                ++calls;
                return x < y;
            });
            std::cout << a << " " << v[0] << std::endl;
            std::cerr << calls << std::endl;
        }
    """)
    assert (proc.returncode, proc.stdout) == (0, "24 1\n"), proc.stderr
    entered = _entered(events)
    assert entered["fact"] == 4
    compared = int(next(line for line in proc.stderr.split() if line.isdigit()))
    assert entered["lambda"] == compared
