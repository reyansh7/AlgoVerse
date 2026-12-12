"""A program that does not compile is rejected before it runs, and the message names the failing line."""
from __future__ import annotations

import re
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.java import find_javac

CASES = {
    # file name: (source, line the error is on)
    "bad.py": ("x = 1\nprint(x\ny = 2\n", 2),
    "bad.cpp": ('#include <iostream>\nint main(){\n  int a = 1;\n  std::cout << b << "\\n";\n}\n', 4),
    "Bad.java": ('public class Bad {\n  public static void main(String[] a){\n    int x = "s";\n    System.out.println(x);\n  }\n}\n', 3),
}
HAVE = {"bad.py": True, "bad.cpp": bool(find_cxx() and find_gdb()), "Bad.java": bool(find_javac())}


@pytest.mark.parametrize("name", sorted(CASES))
def test_compile_error_names_its_line_and_nothing_runs(tmp_path, name):
    if not HAVE[name]:
        pytest.skip("toolchain not available")
    source, line = CASES[name]
    src = tmp_path / name
    src.write_text(source, encoding="utf-8")
    proc = subprocess.run([sys.executable, "-m", "algoverse", "run", "--no-open", str(src)],
                          capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
    err = proc.stderr
    assert proc.returncode == 1, err
    assert "not executed" in err or "not imported or executed" in err, err
    named = [int(n) for n in re.findall(rf"{re.escape(name)}\"?:(\d+)|line (\d+)", err) for n in n if n]
    assert line in named, f"expected line {line} in: {err}"
