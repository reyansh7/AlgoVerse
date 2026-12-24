"""A program packed onto one line is traced line by line, and the recording says what that leaves out."""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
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


@needs_cxx
def test_a_line_holding_many_statements_is_reported(tmp_path):
    events = _trace(tmp_path, "#include <cstdio>\n"
                    "int main(){int a=1;int b=2;int c=3;int d=4;a+=b;b+=c;c+=d;d+=a;printf(\"%d\\n\",d);return 0;}\n")
    (gap,) = [e for e in events if e["k"] == "gap"]
    assert gap["scope"] == "values" and "line 2" in gap["detail"] and "statements" in gap["detail"]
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


@needs_cxx
def test_a_line_changing_one_variable_twice_is_reported(tmp_path):
    events = _trace(tmp_path, "#include <cstdio>\nint main() {\n    int x = 1;\n"
                              "    x += 1; x *= 3;\n    printf(\"%d\\n\", x);\n}\n")
    (gap,) = [e for e in events if e["k"] == "gap"]
    assert gap["scope"] == "values" and "line 4" in gap["detail"] and "x" in gap["detail"]
    assert events[-1]["complete"] is False
