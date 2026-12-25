"""The Java tracer must not report anything it did not see.

A frame that was still open when recording stopped has no observed exit, and two
statements on one line are two changes, not one.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.java import find_javac

SDK = Path(__file__).resolve().parents[1]

pytestmark = pytest.mark.skipif(not find_javac(), reason="javac not found")

# 6000 calls are far more than the 20,000 debugger events a recording holds.
PAST_THE_CAP = """public class Main {
  static int twice(int x) {
    int y = x * 2;
    return y;
  }
  static void work() {
    int total = 0;
    for (int i = 0; i < 6000; i++) {
      total += twice(i);
    }
    System.out.println(total);
  }
  public static void main(String[] args) {
    work();
    %s
  }
}
"""

SLEEPS = """public class Main {
  static void slow() throws InterruptedException {
    Thread.sleep(600000);
  }
  public static void main(String[] args) throws InterruptedException {
    slow();
  }
}
"""

EXITS = """public class Main {
  static void stop() {
    System.exit(3);
  }
  public static void main(String[] args) {
    stop();
  }
}
"""

THROWS = """public class Main {
  static void boom() {
    throw new IllegalStateException("no");
  }
  public static void main(String[] args) {
    boom();
  }
}
"""

WINDOW = """import java.util.*;

public class Main {
  static void slide(int[] nums, int k) {
    Deque<Integer> window = new ArrayDeque<>();
    for (int i = 0; i < nums.length; i++) {
      if (!window.isEmpty() && window.peekFirst() <= i - k) window.pollFirst();
      while (!window.isEmpty() && nums[window.peekLast()] <= nums[i]) window.pollLast();
      window.addLast(i);
    }
  }
  public static void main(String[] args) {
    slide(new int[]{5, 4, 3, 2, 6, 1, 7}, %d);
  }
}
"""

COMPOUND = """import java.util.*;

public class Main {
  public static void main(String[] args) {
    Deque<Integer> q = new ArrayDeque<>(List.of(1, 2, 3, 4, 5, 6));
    q.pollLast(); q.pollLast();
    q.pollFirst(); q.addLast(9); q.pollLast();
    for (int i = 0; i < 2; i++) { q.pollLast(); q.pollLast(); }
    int[] a = {1, 2};
    a[0] = 7; a[1] = 8;
    int x = 0;
    x = 1; x = 2;
  }
}
"""


SWAPS = """public class Main {
  public static void main(String[] args) {
    int n = 80;
    int[] a = new int[n];
    for (int i = 0; i < n; i++) a[i] = n - i;
    for (int i = 0; i < n; i++)
      for (int j = 0; j + 1 < n - i; j++)
        if (a[j] > a[j + 1]) {
          int t = a[j]; a[j] = a[j + 1]; a[j + 1] = t;
        }
    int[] b = {1, 2, 3, 4};
    for (int l = 0, r = 3; l < r; l++, r--) { int t = b[l]; b[l] = b[r]; b[r] = t; }
    System.out.println(a[0] + b[0]);
  }
}
"""


def record(tmp_path: Path, source: str, timeout_s: str | None = None) -> tuple[list[dict], subprocess.CompletedProcess]:
    path = tmp_path / "Main.java"
    path.write_text(source, encoding="utf-8")
    out = tmp_path / "run.avtrace"
    env = {**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0"}
    env.pop("ALGOVERSE_RUN_TIMEOUT", None)
    if timeout_s:
        env["ALGOVERSE_RUN_TIMEOUT"] = timeout_s
    proc = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", str(path), "--no-open", "--save", str(out)],
        env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=600,
    )
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines() if line]
    return events, proc


def frames(events: list[dict]) -> dict[str, list[str]]:
    """How each function's frames ended: one entry per exit event."""
    names = {e["fr"]: e["fn"]["name"] for e in events if e["k"] == "frame.enter"}
    ends: dict[str, list[str]] = {name: [] for name in names.values()}
    for e in events:
        if e["k"] == "frame.exit":
            ends[names[e["fr"]]].append(e["how"])
    return ends


def gaps(events: list[dict]) -> list[str]:
    return [e["reason"] for e in events if e["k"] == "gap"]


def test_a_cap_leaves_open_frames_open(tmp_path: Path) -> None:
    events, proc = record(tmp_path, PAST_THE_CAP % "")
    assert proc.returncode == 0
    assert proc.stdout.split() == [b"35994000"]
    assert gaps(events) == ["max_events"]
    cut = next(i for i, e in enumerate(events) if e["k"] == "gap")
    assert not [e for e in events[cut:] if e["k"].startswith(("frame.", "var.", "obj.")) or e["k"] == "line"]
    ends = frames(events)
    assert ends["work"] == []
    assert ends["main"] == []
    assert events[-1]["complete"] is False


def test_an_exception_after_the_cap_does_not_unwind_stale_frames(tmp_path: Path) -> None:
    events, proc = record(tmp_path, PAST_THE_CAP % 'throw new IllegalStateException("late");')
    assert proc.returncode == 1
    assert frames(events)["work"] == []
    assert frames(events)["main"] == []
    assert events[-1]["outcome"] == "exception"
    assert events[-1]["complete"] is False


def test_a_timeout_leaves_open_frames_open(tmp_path: Path) -> None:
    events, _ = record(tmp_path, SLEEPS, timeout_s="8")
    assert gaps(events) == ["timeout"]
    assert frames(events) == {"main": [], "slow": []}
    assert events[-1]["outcome"] == "timeout"
    assert events[-1]["complete"] is False


def test_system_exit_unwinds_and_returns_nothing(tmp_path: Path) -> None:
    events, proc = record(tmp_path, EXITS)
    assert proc.returncode == 3
    assert frames(events) == {"main": ["unwind"], "stop": ["unwind"]}
    assert [e["x"]["java"]["exit"] for e in events if e["k"] == "frame.exit"] == [3, 3]
    assert events[-1]["complete"] is True


def test_an_uncaught_exception_still_unwinds(tmp_path: Path) -> None:
    events, proc = record(tmp_path, THROWS)
    assert proc.returncode == 1
    assert frames(events) == {"main": ["unwind"], "boom": ["unwind"]}


def states(events: list[dict], oid: int) -> list[tuple[int, list]]:
    """(line, contents) of every recorded change to one deque or array."""
    out = []
    items: list = []
    for e in events:
        if e["k"] == "obj.new" and e["oid"] == oid:
            items = [v["v"] for v in e["snap"]["items"]]
        elif e["k"] == "obj.mut" and e["oid"] == oid:
            if e["op"] == "replace":
                items = [v["v"] for v in e["snap"]["items"]]
            elif e["op"] == "set":
                items = list(items)
                items[e["path"][0]] = e["v"]["v"]
            else:
                raise AssertionError(f"unexpected op {e['op']}")
            out.append((e["loc"]["l"], items))
    return out


def made(events: list[dict], type_name: str) -> int:
    return next(e["oid"] for e in events if e["k"] == "obj.new" and e["type"]["name"] == type_name)


@pytest.mark.parametrize("k", [3, 7])
def test_every_window_removal_is_its_own_change_on_its_line(tmp_path: Path, k: int) -> None:
    nums = [5, 4, 3, 2, 6, 1, 7]
    window: list[int]
    expected, window = [], []
    for i, n in enumerate(nums):
        if window and window[0] <= i - k:
            window.pop(0)
            expected.append((7, list(window)))
        while window and nums[window[-1]] <= n:
            window.pop()
            expected.append((8, list(window)))
        window.append(i)
        expected.append((9, list(window)))
    events, _ = record(tmp_path, WINDOW % k)
    assert states(events, made(events, "java.util.ArrayDeque")) == expected
    assert frames(events) == {"main": ["return"], "slide": ["return"]}
    assert events[-1]["complete"] is True


def test_statements_sharing_a_line_are_separate_changes(tmp_path: Path) -> None:
    events, _ = record(tmp_path, COMPOUND)
    assert states(events, made(events, "java.util.ArrayDeque")) == [
        (6, [1, 2, 3, 4, 5]), (6, [1, 2, 3, 4]),
        (7, [2, 3, 4]), (7, [2, 3, 4, 9]), (7, [2, 3, 4]),
        (8, [2, 3]), (8, [2]), (8, []),
    ]
    assert states(events, made(events, "int[]")) == [(10, [7, 2]), (10, [7, 8])]
    assert [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "x"] == [0, 1, 2]
    assert events[-1]["complete"] is True


def test_lines_that_swap_are_not_stepped_by_statement(tmp_path: Path) -> None:
    events, proc = record(tmp_path, SWAPS)
    assert proc.stdout.split() == [b"5"]
    assert gaps(events) == []
    assert events[-1]["complete"] is True
    reverse = [e for e in events if e["k"] == "obj.mut" and e["loc"]["l"] == 12]
    assert [e["op"] for e in reverse] == ["set", "set", "set", "set"]


# 600 rows of 4: one read of the program per row at every stop.
TALL = """public class Main {
  static int[][] grid = new int[600][4];
  public static void main(String[] args) {
    for (int i = 0; i < 40; i++) {
      grid[i][1] = i;
    }
    System.out.println(grid[39][1]);
  }
}
"""


def test_a_tall_nested_array_is_read_in_part_and_says_so(tmp_path):
    import time
    started = time.monotonic()
    events, proc = record(tmp_path, TALL)
    assert proc.stdout.split() == [b"39"], proc.stdout
    gaps = [e["detail"] for e in events if e["k"] == "gap"]
    assert any("rows of a large nested array" in d for d in gaps), gaps
    new = [e for e in events if e["k"] == "obj.new" and e["snap"].get("kind") == "list" and e["snap"].get("len") == 600]
    assert new, "the outer array is still recorded"
    assert events[-1]["complete"] is False
    assert time.monotonic() - started < 120


def test_a_run_that_uses_up_its_tracing_time_goes_on_untraced(tmp_path, monkeypatch):
    monkeypatch.setenv("ALGOVERSE_TRACE_BUDGET_S", "2")
    events, proc = record(tmp_path, PAST_THE_CAP.replace("i < 6000", "i < 200000") % "")
    assert proc.returncode == 0
    # What the program prints untraced: the sum, wrapped to a Java int.
    assert proc.stdout.split() == [str(sum(2 * i for i in range(200000)) % 2**32).encode()], proc.stdout
    gaps = [e["detail"] for e in events if e["k"] == "gap"]
    assert any("s of tracing were used" in d for d in gaps), gaps
    assert events[-1]["complete"] is False


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-5", "0", "soon"])
def test_a_budget_that_is_not_a_positive_number_means_the_default(tmp_path, monkeypatch, value):
    # NaN or infinity must not switch the limit off; every other bad value falls back to 120 s too.
    monkeypatch.setenv("ALGOVERSE_TRACE_BUDGET_S", value)
    events, proc = record(tmp_path, PAST_THE_CAP.replace("i < 6000", "i < 50") % "")
    assert proc.returncode == 0
    assert not any("s of tracing were used" in e.get("detail", "") for e in events if e["k"] == "gap")
    assert events[-1]["complete"] is True
