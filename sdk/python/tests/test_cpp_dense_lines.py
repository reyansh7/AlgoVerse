"""A line holding several statements is recorded statement by statement, or the recording says it was not."""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_relayout import planned
from algoverse.adapters.cxx_source import rewritten_on, statements_on

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


@pytest.mark.parametrize("line, count", [
    ("int a = 0; int b = 1;", 2),
    ("for (int i = 0; i < n; ++i) cin >> a[i];", 1),
    ('puts(";;;;;;;;"); // ; ; ;', 1),
    ("int main(){int a=1;int b=2;int c=3;int d=4;a+=b;b+=c;c+=d;d+=a;return 0;}", 9),
])
def test_statements_are_counted_outside_brackets_strings_and_comments(line, count):
    assert statements_on(line) == count


def _trace(tmp_path, source):
    (tmp_path / "t.cpp").write_text(source, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0, run.stderr
    return [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]


def _values(events, name):
    return [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == name]


PACKED = ("#include <cstdio>\n"
          "int main(){int a=1;int b=2;int c=3;int d=4;a+=b;b+=c;c+=d;d+=a;printf(\"%d\\n\",d);return 0;}\n")
TWICE = "#include <cstdio>\nint main() {\n    int x = 1;\n    x += 1; x *= 3;\n    printf(\"%d\\n\", x);\n}\n"


@needs_cxx
def test_a_packed_line_is_recorded_statement_by_statement(tmp_path):
    events = _trace(tmp_path, PACKED)
    assert not [e for e in events if e["k"] == "gap"], events
    assert events[-1]["complete"] is True
    assert _values(events, "a") == [1, 3] and _values(events, "d") == [4, 7]
    assert next(e for e in events if e["k"] == "source")["text"] == PACKED, "the user's own text is what is shown"
    assert {e["loc"]["l"] for e in events if e["k"] == "line"} == {2}, "every step is on the user's line"
    assert sum(e["k"] == "line" for e in events) >= 9


@needs_cxx
def test_lines_after_a_split_one_keep_their_numbers(tmp_path):
    events = _trace(tmp_path, "#include <cstdio>\nint twice(int v) { int w = v; w += v; return w; }\n"
                              "int main() {\n    int x = 1;\n    x = twice(x); x += 1;\n"
                              "    printf(\"%d\\n\", x);\n}\n")
    assert events[-1]["complete"] is True
    assert [e["fn"]["line"] for e in events if e["k"] == "frame.enter"] == [4, 2]
    lines = [e["loc"]["l"] for e in events if e["k"] == "line"]
    assert set(lines) <= {2, 3, 4, 5, 6, 7} and lines.count(2) >= 3 and 6 in lines, lines
    assert _values(events, "x") == [1, 2, 3]


@needs_cxx
def test_a_line_changing_one_variable_twice_is_recorded_twice(tmp_path):
    events = _trace(tmp_path, TWICE)
    assert not [e for e in events if e["k"] == "gap"], events
    assert events[-1]["complete"] is True
    assert _values(events, "x") == [1, 2, 6]


# A program that can see its own line numbers is traced exactly as written.
@needs_cxx
def test_a_line_holding_many_statements_is_reported(tmp_path):
    events = _trace(tmp_path, "#include <cassert>\n" + PACKED.replace("return 0;", "assert(d>0);return 0;"))
    (gap,) = [e for e in events if e["k"] == "gap"]
    assert gap["scope"] == "values" and "line 3" in gap["detail"] and "statements" in gap["detail"]
    assert events[-1]["complete"] is False


@needs_cxx
def test_a_line_changing_one_variable_twice_is_reported(tmp_path):
    events = _trace(tmp_path, TWICE.replace('"%d\\n", x', '"%d %d\\n", x, __LINE__'))
    (gap,) = [e for e in events if e["k"] == "gap"]
    assert gap["scope"] == "values" and "line 4" in gap["detail"] and "x" in gap["detail"]
    assert events[-1]["complete"] is False


@needs_cxx
def test_a_few_statements_on_a_line_are_ordinary(tmp_path):
    events = _trace(tmp_path, "#include <cstdio>\nint main() {\n    int a = 1; int b = 2;\n"
                              "    a += b; b += a;\n    printf(\"%d %d\\n\", a, b);\n}\n")
    assert not [e for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True


@pytest.mark.parametrize("line, name", [
    ("int l, r; cin >> l >> r; l--; r--;", "l"),
    ("x = 0; x += 2;", "x"),
    ("q.push(1); q.push(2);", "q"),
    ("{ total = 1; total *= 3; }", "total"),
    ("a += b; b += a;", None),
    ("if (a) x = 1; else x = 2;", None),
    ("case 1: x = 1; break; case 2: x = 2; break;", None),
    ("a->next = b; c->next = d;", None),
    ("for (int i = 0; i < n; ++i) cin >> a[i];", None),
    ('cout << x; cout << x;', None),
])
def test_a_name_changed_twice_on_one_line_is_found(line, name):
    assert rewritten_on(line) == name


def test_only_newlines_are_added_and_none_inside_text():
    source = ("#include <string>\n#define BOTH(a) a; a\n"
              "int main() { std::string s = \"a;{b}\"; char c = ';'; int n = 1'000; n += 1; n *= 2; /* x; y; */ "
              "auto r = R\"(p;\nq)\"; int v[] = {1, 2}; for (int i = 0; i < 2; ++i) { n += i; n -= i; } } // z; w;\n")
    plan = planned(source)
    assert plan
    text, lines = plan
    assert text.replace("\n", "") == source.replace("\n", "")
    for kept in ('"a;{b}"', "';'", "1'000;", "/* x; y; */", 'R"(p;\nq)"', "#define BOTH(a) a; a", "// z; w;",
                 "for (int i = 0; i < 2; ++i) {", "int v[] = {1, 2};"):
        assert kept in text, kept
    assert len(lines) == text.count("\n") + 1 and lines == sorted(lines) and set(lines) <= {1, 2, 3, 4, 5}


@pytest.mark.parametrize("extra", ["int l = __LINE__;", "void f(int x) { assert(x); }",
                                   "auto h = std::source_location::current();", '#include "mine.h"', "// kept \\"])
def test_a_program_that_can_tell_how_it_is_laid_out_is_left_alone(extra):
    assert planned(f"int main() {{ int x = 1; x += 1; x *= 2; }}\n{extra}\n") is None


def test_a_loop_on_one_line_keeps_its_own_limits():
    # Stepping every turn of a split loop costs far more than the capped one-line loop.
    assert planned("int main() {\n    for (char c : s) { h ^= c; h *= 31; }\n}\n") is None
    assert planned("int main() {\n    while (n) { n /= 2; t += 1; t *= 2; }\n}\n") is None


def test_ordinary_lines_are_left_alone():
    assert planned("int main() {\n    int a = 1; int b = 2;\n    return a + b;\n}\n") is None
