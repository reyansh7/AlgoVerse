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
    System.exit(0);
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


def test_system_exit_is_not_a_return(tmp_path: Path) -> None:
    events, proc = record(tmp_path, EXITS)
    assert proc.returncode == 0
    assert frames(events) == {"main": [], "stop": []}


def test_an_uncaught_exception_still_unwinds(tmp_path: Path) -> None:
    events, proc = record(tmp_path, THROWS)
    assert proc.returncode == 1
    assert frames(events) == {"main": ["unwind"], "boom": ["unwind"]}
