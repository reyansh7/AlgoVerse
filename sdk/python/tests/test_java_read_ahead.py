"""Reading ahead changes only the speed of a Java recording, never what it says."""
from __future__ import annotations

import json
import subprocess
import sys

import pytest

from algoverse.adapters.java import find_java, find_javac
from test_trace_fidelity import ENV

needs_java = pytest.mark.skipif(not (find_java() and find_javac()), reason="needs a JDK")

# Every value here changes between two looks, several by library code the tracer never steps into,
# and through a second name for the same object.
PROGRAM = """
import java.util.*;

public class Main {
    static class Node {
        int val;
        Node next;
        Node(int val) { this.val = val; }
    }

    static int[] shared = {0, 0, 0, 0};

    static void bump(int[][] grid, Node head) {
        grid[0][1] += 5;
        for (Node at = head; at != null; at = at.next) at.val += 1;
    }

    public static void main(String[] args) {
        int[][] grid = new int[3][4];
        int[] alias = grid[2];
        Node head = null;
        for (int i = 4; i > 0; i--) {
            Node node = new Node(i);
            node.next = head;
            head = node;
        }
        int[] data = {5, 3, 9, 1};
        List<Integer> list = new ArrayList<>();
        ArrayDeque<Integer> queue = new ArrayDeque<>();
        Map<String, Integer> counts = new HashMap<>();
        BitSet bits = new BitSet();
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < 4; i++) {
            list.add(i * i);
            queue.add(i);
            counts.merge(i % 2 == 0 ? "even" : "odd", 1, Integer::sum);
            bits.set(i * 2);
            text.append(i);
            alias[i] = i + 1;
            shared[i] = -i;
        }
        Arrays.fill(grid[1], 7);
        System.arraycopy(data, 0, grid[0], 0, 4);
        Arrays.sort(data);
        bump(grid, head);
        list.sort(Comparator.reverseOrder());
        queue.poll();
        head.next.val = 100;
        System.out.println(Arrays.deepToString(grid) + Arrays.toString(data) + list + queue
            + counts + bits + text + head.next.val + Arrays.toString(shared));
    }
}
"""


def _recording(tmp_path, name, env):
    saved = tmp_path / f"{name}.avtrace"
    done = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", str(tmp_path / "Main.java"), "--no-open", "--save", str(saved)],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=250, env=env)
    assert done.returncode == 0, done.stderr
    events = [json.loads(line) for line in saved.read_text(encoding="utf-8").splitlines()]
    for event in events:
        for key in ("t", "session", "created"):
            event.pop(key, None)
    return done.stdout, events


@needs_java
def test_the_recording_is_the_same_with_and_without_reading_ahead(tmp_path):
    (tmp_path / "Main.java").write_text(PROGRAM, encoding="utf-8")
    printed, ahead = _recording(tmp_path, "ahead", ENV)
    serial_printed, serial = _recording(tmp_path, "serial", {**ENV, "ALGOVERSE_JDI_SERIAL_READS": "1"})
    assert printed == serial_printed
    assert printed.strip().startswith(b"[[5, 8, 9, 1], [7, 7, 7, 7], [1, 2, 3, 4]][1, 3, 5, 9][9, 4, 1, 0]")
    assert ahead[1:] == serial[1:]
    # The last values recorded for the list's nodes are the ones the program ended with.
    finals = {}
    for event in ahead:
        if event["k"] == "obj.mut" and event.get("op") == "attr.set" and event["path"][0]["v"] == "val":
            finals[event["oid"]] = event["v"].get("v")
    assert sorted(finals.values()) == [2, 4, 5, 100], finals
