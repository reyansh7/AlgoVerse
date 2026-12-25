"""The Java tracer skips re-reading what a line of bytecode cannot have changed.

Skipping must not change what is recorded: a run with every read made (the
debug switch ALGOVERSE_JDI_FULL_READS) and a run that skips give the same
recording, event for event, and the program's own output and exit status match.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.java import find_java, find_javac

pytestmark = pytest.mark.skipif(find_javac() is None or find_java() is None, reason="javac or java is not on PATH")

# One program that writes through every path a skipped read could miss: a local
# store, an array store in a callee through an alias, a static array, a field of
# a user object, a JDK collection changed by a call, a value replaced in a map
# (no structural change), an exception caught two frames up, and a one-line loop.
SINGLE_THREAD = """
import java.util.*;
public class Main {
    static int[] shared = new int[4];
    static int calls;
    static class Box { int n; List<Integer> xs = new ArrayList<>(); void add(int v) { n += v; xs.add(v); } }
    static void poke(int[] arr, int k) { arr[k % arr.length] += k; calls++; }
    static void viaStatic(int k) { shared[k % 4] = k * 3; }
    static void boom(int d) { if (d == 0) throw new IllegalStateException("x"); boom(d - 1); }
    public static void main(String[] args) {
        int[] a = new int[5];
        int[] alias = a;
        int[][] grid = new int[3][3];
        Map<String, Integer> counts = new HashMap<>();
        List<Integer> seen = new ArrayList<>();
        Box box = new Box();
        long big = 1L << 33;
        double ratio = 0.5;
        for (int i = 0; i < 9; i++) {
            poke(alias, i);
            viaStatic(i);
            grid[i % 3][(i + 1) % 3] = i;
            counts.put("k" + (i % 3), counts.getOrDefault("k" + (i % 3), 0) + 1);
            if (!seen.contains(i % 4)) seen.add(i % 4);
            box.add(i);
            big += i; ratio *= 1.25;
            if (a[i % 5] > 12) { a[0] = 0; }
        }
        int total = 0;
        for (int i = 0; i < 4; i++) total += shared[i]; for (int j = 0; j < 3; j++) total += j;
        try { boom(2); } catch (IllegalStateException e) { total++; }
        Arrays.fill(a, 9);
        System.out.println(Arrays.toString(a) + counts + seen + box.n + total + big + ratio + calls);
    }
}
"""

# A second thread writes the array while the main one is inside a line that makes no call (entering the lock the
# worker holds): skipping the read there would lose the writes, so the tracer must have noticed the thread. The
# order is fixed by waiting, not by timing: main asks for the lock only once the worker holds it, and the worker
# writes only once main is blocked on it, so the writes land inside that one line.
TWO_THREADS = """
public class Main {
    static final Object lock = new Object();
    public static void main(String[] args) throws Exception {
        int[] data = new int[4];
        Thread asking = Thread.currentThread();
        java.util.concurrent.CountDownLatch held = new java.util.concurrent.CountDownLatch(1);
        Thread t = new Thread(() -> {
            synchronized (lock) {
                held.countDown();
                while (asking.getState() != Thread.State.BLOCKED) Thread.yield();
                for (int i = 0; i < 4; i++) data[i] = i + 10;
            }
        });
        int before = data[0];
        t.start();
        held.await();
        synchronized (lock) { }
        int sum = 0;
        for (int i = 0; i < 4; i++) sum += data[i];
        System.out.println(before + " " + sum);
    }
}
"""

# A list that contains itself: a read repeated on an unchanged heap would not repeat what the first one did.
CYCLE = """
import java.util.*;
public class Main {
    public static void main(String[] args) {
        Object[] cyc = new Object[2];
        cyc[0] = cyc;
        int n = 0;
        for (int i = 0; i < 3; i++) n += i;
        List<Object> self = new ArrayList<>();
        self.add(self);
        for (int i = 0; i < 3; i++) n += i;
        System.out.println(n + " " + cyc.length + " " + self.size());
    }
}
"""


def _trace(tmp_path: Path, source: str, tag: str, *, every_read: bool):
    # The same path for both runs: the recording names the file it traced.
    src = tmp_path / "prog" / "Main.java"
    src.parent.mkdir(exist_ok=True)
    src.write_text(source, encoding="utf-8")
    out = tmp_path / f"{tag}.avtrace"
    env = dict(os.environ, PYTHONPATH=str(Path(__file__).resolve().parents[1]), ALGOVERSE_OPEN="0")
    env.pop("ALGOVERSE_JDI_FULL_READS", None)
    if every_read:
        env["ALGOVERSE_JDI_FULL_READS"] = "1"
    proc = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", str(out), str(src)],
        capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL, timeout=300, check=False,
    )
    events = []
    for line in out.read_text(encoding="utf-8").splitlines():
        ev = json.loads(line)
        ev.pop("t", None)
        if ev["k"] == "session":
            ev.pop("session", None)
            ev.pop("created", None)
        events.append(ev)
    return proc, events


def main_thread_events(events):
    """The events with what depends on where the other thread's gap fell taken out."""
    kept = []
    for e in events:
        if e["k"] == "gap" and e.get("scope") == "lanes":
            continue
        e = {k: v for k, v in e.items() if k != "seq"}
        if e.get("p") == "reconstructed":
            e.pop("x", None)  # the attribution cites sequence numbers
        kept.append(e)
    return kept


@pytest.mark.parametrize("name,source", [("single", SINGLE_THREAD), ("threads", TWO_THREADS), ("cycle", CYCLE)])
def test_skipping_reads_records_the_same_trace(tmp_path, name, source):
    full, full_events = _trace(tmp_path, source, f"{name}-full", every_read=True)
    skipped, skipped_events = _trace(tmp_path, source, f"{name}-skip", every_read=False)
    assert full.returncode == skipped.returncode == 0, full.stderr + skipped.stderr
    assert full.stdout == skipped.stdout
    assert full.stderr == skipped.stderr
    if name == "threads":
        # A second thread runs while the main one is traced, so where its gap lands among the main
        # thread's events, and so the sequence numbers and the evidence ranges that cite them, is up
        # to the scheduler. Everything else the main thread did must agree event for event.
        for events in (full_events, skipped_events):
            assert len([e for e in events if e["k"] == "gap" and e.get("scope") == "lanes"]) == 1
            assert events[-1]["complete"] is False
        assert main_thread_events(full_events) == main_thread_events(skipped_events)
        assert [e["v"]["v"] for e in skipped_events if e["k"] == "obj.mut"] == [10, 11, 12, 13]
        assert sum(1 for e in skipped_events if e["k"] in ("var.set", "obj.mut")) > 5
        return
    assert full_events == skipped_events
    # The comparison means something only if the run recorded values changing.
    assert sum(1 for e in skipped_events if e["k"] in ("var.set", "obj.mut")) > 5


def test_skipping_still_records_a_write_made_by_a_callee(tmp_path):
    source = """
public class Main {
    static void fill(int[] a) { for (int i = 0; i < a.length; i++) a[i] = i + 1; }
    public static void main(String[] args) {
        int[] a = new int[3];
        int before = a[0];
        fill(a);
        int after = a[2];
        System.out.println(before + " " + after);
    }
}
"""
    proc, events = _trace(tmp_path, source, "callee", every_read=False)
    assert proc.returncode == 0, proc.stderr
    writes = [e for e in events if e["k"] == "obj.mut" and e.get("op") == "set"]
    assert [(e["path"], e["v"]["v"]) for e in writes] == [([0], 1), ([1], 2), ([2], 3)]


# A thread started by a static initializer is already running when the tracer reaches main, so no
# ThreadStart event follows. Skipping must still switch itself off: a value that another thread keeps
# changing is read at every stop, whatever the line before it did.
BACKGROUND_THREAD = """
public class Main {
    static volatile int ticks;
    static {
        Thread t = new Thread(() -> { while (true) ticks++; });
        t.setDaemon(true);
        t.start();
        try { Thread.sleep(40); } catch (InterruptedException e) { }
    }
    public static void main(String[] args) {
        int a = ticks;
        int b = ticks;
        int c = ticks;
        int d = ticks;
        int e = ticks;
        int f = ticks;
        int g = ticks;
        int h = ticks;
        System.out.println(a < b && b < c && c < d && d < e && e < f && f < g && g < h);
    }
}
"""


def test_a_thread_already_running_before_main_turns_skipping_off(tmp_path):
    proc, events = _trace(tmp_path, BACKGROUND_THREAD, "bg", every_read=False)
    assert proc.returncode == 0, proc.stderr
    seen = {json.dumps(e.get("v"), sort_keys=True) for e in events if e["k"] == "var.set" and e.get("name") == "ticks"}
    assert len(seen) >= 4, f"the changing static was recorded with {len(seen)} value(s): it was not re-read"


def test_another_threads_calls_are_a_gap_not_part_of_the_main_threads_story(tmp_path):
    proc, events = _trace(tmp_path, TWO_THREADS, "lanes", every_read=False)
    assert proc.returncode == 0 and proc.stdout.strip() == "0 46", proc.stderr
    # main is entered once and returns: the worker's lambda is not a call main made or left for.
    assert [e["fn"]["name"] for e in events if e["k"] == "frame.enter"] == ["main"]
    assert [e.get("how") for e in events if e["k"] == "frame.exit"] == ["return"]
    assert [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "sum"][-1] == 46
    assert any(e["k"] == "gap" and e["scope"] == "lanes" for e in events)
    assert events[-1]["complete"] is False
