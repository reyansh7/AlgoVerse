"""Java IR v1 adapter: real JDI tracing, CLI, conformance."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.java import find_java, find_javac

REPO = Path(__file__).resolve().parents[3]
FIXTURES = REPO / "adapters" / "conformance" / "fixtures" / "java"
CHECKER = REPO / "adapters" / "conformance" / "check.py"

pytestmark = pytest.mark.skipif(
    find_javac() is None or find_java() is None,
    reason="javac or java is not on PATH",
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
def test_java_conformance(tmp_path, fixture):
    src = FIXTURES / f"{fixture}.java"
    rec = tmp_path / f"{fixture}.avtrace"
    proc = _run(src, "--save", str(rec))
    assert rec.is_file(), proc.stderr + proc.stdout
    assert proc.returncode == 0, proc.stderr + proc.stdout
    rc = conformance.main(["--trace", str(rec), "--fixture", fixture])
    assert rc == 0, rec.read_text(encoding="utf-8")[:4000]


def test_java_stdout_and_exit_zero(tmp_path):
    src = FIXTURES / "add.java"
    rec = tmp_path / "add.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "42" in proc.stdout


def _trace(tmp_path, source: str, stdout: str):
    src = tmp_path / "Main.java"
    src.write_text(source, encoding="utf-8")
    rec = tmp_path / "program.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 0, proc.stderr
    assert stdout in proc.stdout
    events = [json.loads(line) for line in rec.read_text(encoding="utf-8").splitlines()]
    for event in events:
        if event["k"] not in ("obj.new", "obj.mut"):
            continue
        attribution = event["x"]["attribution"]
        assert event["p"] == "reconstructed"
        assert attribution["observedAt"]["f"] == event["loc"]["f"]  # loc: executed; observedAt: the stop
        assert "cause" not in attribution
        assert all(0 <= seq < event["seq"] for seq in attribution["evidence"])
        if event["k"] == "obj.new":
            assert attribution["status"] == "unknown"
        else:
            assert any(events[i].get("oid") == event["oid"] for i in attribution["evidence"])
        if attribution["status"] == "interval":
            start = attribution["from"]
            if "seq" in start:
                line = events[start["seq"]]
                assert start["seq"] in attribution["evidence"]
                assert (line["k"], line["fr"], line["loc"]) == ("line", start["fr"], start["loc"])
    return events


def test_java_list_diff_keeps_both_stops_and_expires_loop_locals(tmp_path):
    events = _trace(tmp_path, """import java.util.*;
class Main {
    public static void main(String[] args) {
        List<int[]> rows = new ArrayList<>();
        for (int i = 0; i < 2; i++) {
            int col = i + 1;
            rows.add(new int[]{i, col});
        }
        System.out.println(Arrays.deepToString(rows.toArray()));
    }
}
""", "[[0, 1], [1, 2]]")
    adds = [e for e in events if e.get("op") == "append"]
    assert [e["path"] for e in adds] == [[0], [1]]
    assert all(e["loc"]["l"] == 7 and e["x"]["attribution"]["observedAt"]["l"] == 5 for e in adds)
    assert all(events[e["x"]["attribution"]["from"]["seq"]]["loc"]["l"] == 7 for e in adds)
    assert all(events[next(i for i, ev in enumerate(events) if ev.get("oid") == e["v"]["oid"])]["loc"]["l"] == 7
               for e in adds)
    assert [e["name"] for e in events if e["k"] == "var.del"].count("col") == 2


def test_java_same_line_writes_library_diffs_and_short_circuit(tmp_path):
    events = _trace(tmp_path, """import java.util.*;
class Main {
    public static void main(String[] args) {
        int[] a = {0, 0};
        int[] alias = a;
        a[0] = 1;
        alias[0] = 2;
        a[0] = 3; a[0] = 4;
        if (a[0] < 0 && ++a[1] > 0) throw new Error();
        Arrays.fill(alias, 6);
        for (int i = 0; i < 2 && ++a[1] > 0; i++) a[0]++;
        System.out.println(Arrays.toString(a));
    }
}
""", "[8, 8]")
    refs = [e["v"] for e in events if e.get("name") in ("a", "alias") and e["k"] == "var.set"]
    assert len(refs) == 2 and refs[0] == refs[1]
    writes = [e for e in events if e["k"] == "obj.mut" and e["oid"] == refs[0]["oid"]]
    assert [(e["old"]["v"], e["v"]["v"]) for e in writes[:4]] == [(0, 1), (1, 2), (2, 3), (3, 4)]
    assert [e["loc"]["l"] for e in writes[:4]] == [6, 7, 8, 8]
    assert [e["x"]["attribution"]["observedAt"]["l"] for e in writes[:4]] == [7, 8, 8, 9]
    assert [(e["path"], e["old"]["v"], e["v"]["v"]) for e in writes[4:6]] == [([0], 4, 6), ([1], 0, 6)]
    assert all(e["x"]["attribution"]["from"]["loc"]["l"] == 10 for e in writes[4:6])
    assert {e["path"][0]: e["v"]["v"] for e in writes} == {0: 8, 1: 8}


def test_java_constructor_recursion_exception_and_return_boundaries(tmp_path):
    events = _trace(tmp_path, """class Main {
    int value;
    Main(int x) { value = x; }
    static int visit(Main box, int depth) {
        if (depth == 0) return ++box.value;
        return visit(box, depth - 1);
    }
    static void fail(Main box) { box.value++; throw new IllegalStateException(); }
    public static void main(String[] args) {
        Main box = new Main(1);
        int result = visit(box, 2);
        try { fail(box); }
        catch (IllegalStateException ex) { System.out.println(result + "/" + box.value); }
    }
}
""", "2/3")
    frames = {e["fr"]: e["fn"]["name"] for e in events if e["k"] == "frame.enter"}
    assert list(frames.values()).count("visit") == 3
    changes = [e for e in events if e.get("op") == "attr.set" and "old" in e]
    assert [(frames[e["fr"]], e["loc"]["l"], e["old"]["v"], e["v"]["v"]) for e in changes] == [
        ("Main", 3, 0, 1), ("visit", 5, 1, 2), ("fail", 8, 2, 3),
    ]
    assert any(e["k"] == "exc.raise" and e["seq"] > changes[-1]["seq"] for e in events)
    assert any(e["k"] == "frame.exit" and e["how"] == "unwind" and frames[e["fr"]] == "fail" for e in events)


def test_java_null_and_same_name_in_disjoint_scopes(tmp_path):
    events = _trace(tmp_path, """class Main {
    public static void main(String[] args) {
        String s = null;
        { int n = 1;
          System.out.println(n); }
        { int n = 1;
          System.out.println(n); }
        System.out.println(s);
    }
}
""", "null")
    assert [e["v"] for e in events if e.get("name") == "s" and e["k"] == "var.set"] == [{"t": "none"}]
    assert [e["k"] for e in events if e.get("name") == "n"] == ["var.set", "var.del", "var.set", "var.del"]


def test_java_exit_status_preserved(tmp_path):
    src = tmp_path / "bye.java"
    src.write_text(
        "class Main {\n  public static void main(String[] args) {\n    System.exit(3);\n  }\n}\n",
        encoding="utf-8",
    )
    rec = tmp_path / "bye.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode == 3, proc.stderr + proc.stdout


def test_java_compile_error_is_confirmed_and_does_not_run(tmp_path):
    src = tmp_path / "bad.java"
    src.write_text(
        "class Main {\n  public static void main(String[] args) {\n    int x = \"nope\";\n  }\n}\n",
        encoding="utf-8",
    )
    rec = tmp_path / "bad.avtrace"
    proc = _run(src, "--save", str(rec))
    assert proc.returncode != 0
    err = proc.stderr
    assert "confirmed (observed): compile error" in err
    assert "bad.java" in err
    assert "line" in err.lower()
    if rec.is_file():
        text = rec.read_text(encoding="utf-8")
        assert "session.end" not in text


def test_java_stores_are_attributed_to_the_line_that_ran(tmp_path):
    """JDI only shows a store at the next stop. The event's location is the
    statement that ran, not the statement about to run."""
    events = _trace(tmp_path, """class Main {
    static int find(int[] nums, int target) {
        int lo = 0, hi = nums.length - 1;
        while (lo <= hi) {
            int mid = (lo + hi) / 2;
            if (nums[mid] == target) return mid;
            if (nums[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }
    public static void main(String[] args) {
        int[] nums = {1, 3, 5, 7, 9, 11};
        System.out.println(find(nums, 7));
    }
}
""", "3")
    stores = [(e["name"], e["v"].get("v"), e["loc"]["l"]) for e in events
              if e["k"] == "var.set" and e["name"] in ("lo", "hi", "mid")]
    assert stores == [("lo", 0, 3), ("hi", 5, 3), ("mid", 2, 5), ("lo", 3, 7),
                      ("mid", 4, 5), ("hi", 3, 8), ("mid", 3, 5)]
    built = [e for e in events if e["k"] == "obj.new" and e.get("snap", {}).get("len") == 6]
    assert [e["loc"]["l"] for e in built] == [13]
    assert [e["loc"]["l"] for e in events if e["k"] == "var.set" and e["name"] == "nums" and e["fr"] == 1] == [13]


def test_a_jvm_that_dies_without_announcing_it_is_not_a_complete_recording(tmp_path):
    """Killed or crashed, the JVM sends no VMDeath: the recording must not claim a clean, whole run."""
    if os.name == "nt":
        pytest.skip("a JVM cannot send itself a signal on Windows")
    source = tmp_path / "Main.java"
    source.write_text(
        "public class Main {\n"
        "    public static void main(String[] args) throws Exception {\n"
        "        int x = 1;\n"
        "        System.out.println(x);\n"
        "        new ProcessBuilder(\"kill\", \"-KILL\", Long.toString(ProcessHandle.current().pid())).start().waitFor();\n"
        "        x = 2;\n"
        "    }\n"
        "}\n",
        encoding="utf-8",
    )
    out = tmp_path / "t.avtrace"
    proc = _run(source, "--save", str(out))
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    end = events[-1]
    assert proc.returncode == 137 and end["exit_code"] == 137, proc.stderr
    assert end["complete"] is False and end["outcome"] == "detached", end
    assert [e["reason"] for e in events if e["k"] == "gap"] == ["detached"]
