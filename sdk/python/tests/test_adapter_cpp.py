"""C++ IR v1 adapter: real GDB/MI tracing, CLI, conformance."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

REPO = Path(__file__).resolve().parents[3]
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "cpp"
CHECKER = REPO / "adapters" / "conformance" / "check.py"

pytestmark = pytest.mark.skipif(
    find_cxx() is None or find_gdb() is None,
    reason="g++/c++ or gdb is not on PATH",
)

sys.path.insert(0, str(CHECKER.parent))
import check as conformance  # noqa: E402


def _run(script: Path, *extra: str, timeout: float = 60) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(REPO / "sdk" / "python")
    return subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", *extra, str(script)],
        check=False,
        capture_output=True,
        text=True,
        timeout=timeout,
        cwd=str(script.parent),
        env=env,
    )


@pytest.mark.parametrize("fixture", ["add", "exc", "list_mut"])
def test_cpp_conformance(tmp_path, fixture):
    src = FIXTURES / f"{fixture}.cpp"
    rec = tmp_path / f"{fixture}.avtrace"
    proc = _run(src, "--save", str(rec))
    assert rec.is_file(), proc.stderr + proc.stdout
    assert proc.returncode == 0, proc.stderr + proc.stdout
    rc = conformance.main(["--trace", str(rec), "--fixture", fixture])
    assert rc == 0, rec.read_text(encoding="utf-8")[:4000]


def test_cpp_stdout_and_exit_zero(tmp_path):
    src = FIXTURES / "add.cpp"
    rec = tmp_path / "add.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "42" in proc.stdout


def test_cpp_exit_status_preserved(tmp_path):
    src = tmp_path / "bye.cpp"
    src.write_text("int main() { return 3; }\n", encoding="utf-8")
    rec = tmp_path / "bye.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 3, proc.stderr + proc.stdout


def test_cpp_compile_error_is_confirmed_and_does_not_run(tmp_path):
    src = tmp_path / "bad.cpp"
    src.write_text("int main() {\n  return\n}\n", encoding="utf-8")
    rec = tmp_path / "bad.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode != 0
    err = proc.stderr
    assert "confirmed (observed): compile error" in err
    assert "bad.cpp" in err
    assert "line" in err.lower()
    if rec.is_file():
        text = rec.read_text(encoding="utf-8")
        assert "session.end" not in text


def test_cpp_stores_are_attributed_to_the_line_that_ran(tmp_path):
    """GDB only shows a store at the next stop. The event's location is the
    statement that ran, not the statement about to run."""
    src = tmp_path / "main.cpp"
    src.write_text("""#include <iostream>
#include <vector>
int find(const std::vector<int>& nums, int target) {
    int lo = 0, hi = nums.size() - 1;
    while (lo <= hi) {
        int mid = (lo + hi) / 2;
        if (nums[mid] == target) return mid;
        if (nums[mid] < target) lo = mid + 1;
        else hi = mid - 1;
    }
    return -1;
}
int main() {
    std::vector<int> nums = {1, 3, 5, 7, 9, 11};
    std::cout << find(nums, 7) << std::endl;
}
""", encoding="utf-8")
    rec = tmp_path / "program.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr
    events = [json.loads(line) for line in rec.read_text(encoding="utf-8").splitlines()]
    stores = [(e["name"], e["v"].get("v"), e["loc"]["l"]) for e in events
              if e["k"] == "var.set" and e["name"] in ("lo", "hi", "mid") and e["v"]["t"] == "int"]
    assert stores == [("lo", 0, 4), ("hi", 5, 4), ("mid", 2, 6), ("lo", 3, 8),
                      ("mid", 4, 6), ("hi", 3, 9), ("mid", 3, 6)]
    built = [e for e in events if e["k"] == "obj.new" and e.get("snap", {}).get("len") == 6]
    assert [e["loc"]["l"] for e in built] == [14]


def test_cpp_range_for_variable_is_recorded_for_each_item(tmp_path):
    src = tmp_path / "main.cpp"
    src.write_text("""#include <iostream>
#include <vector>
int main() {
    std::vector<int> items = {4, 9, 9, 2};
    int total = 0;
    for (int item : items) {
        total += item;
    }
    std::cout << total << std::endl;
}
""", encoding="utf-8")
    rec = tmp_path / "program.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr
    events = [json.loads(line) for line in rec.read_text(encoding="utf-8").splitlines()]
    bound = [e["v"]["v"] for e in events
             if e["k"] == "var.set" and e["name"] == "item" and e["v"]["t"] == "int"]
    assert bound == [4, 9, 2]  # an unchanged value is not a second store
