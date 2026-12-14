"""Every exception a Java program raises is recorded, not only the first."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse.adapters.java import find_java, find_javac

pytestmark = pytest.mark.skipif(find_javac() is None or find_java() is None, reason="javac or java is not on PATH")

SOURCE = """
public class Main {
    static void fail(String why) { throw new IllegalStateException(why); }
    public static void main(String[] args) {
        try { fail("first"); } catch (IllegalStateException e) { System.out.println(e.getMessage()); }
        try { Integer.parseInt("x"); } catch (NumberFormatException e) { System.out.println("second"); }
        throw new RuntimeException("third");
    }
}
"""


def test_later_and_uncaught_exceptions_are_recorded(tmp_path: Path):
    src = tmp_path / "Main.java"
    src.write_text(SOURCE, encoding="utf-8")
    out = tmp_path / "t.avtrace"
    env = dict(os.environ, PYTHONPATH=str(Path(__file__).resolve().parents[1]), ALGOVERSE_OPEN="0")
    r = subprocess.run([sys.executable, "-m", "algoverse", "run", "--no-open", "--save", str(out), str(src)],
                       capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL, timeout=120, check=False)
    assert r.returncode == 1, r.stderr
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    raised = [e["exc"] for e in events if e["k"] == "exc.raise"]
    assert [x["type"] for x in raised] == ["IllegalStateException", "NumberFormatException", "RuntimeException"]
    assert raised[-1]["msg"] == "third"
    assert [e["exc"]["type"] for e in events if e["k"] == "exc.handled"] == ["IllegalStateException", "NumberFormatException"]
    assert all(e["loc"].get("l") in (3, 5, 6, 7) for e in events if e["k"].startswith("exc."))
    assert events[-1]["outcome"] == "exception"


def test_a_catch_belongs_to_the_catching_frame(tmp_path: Path):
    src = tmp_path / "Main.java"
    src.write_text("""
public class Main {
    static void fail(int k) { if (k == 0) throw new IllegalStateException("b"); fail(k - 1); }
    public static void main(String[] args) {
        try { fail(2); } catch (IllegalStateException e) { System.out.println("caught"); }
    }
}
""", encoding="utf-8")
    out = tmp_path / "t.avtrace"
    env = dict(os.environ, PYTHONPATH=str(Path(__file__).resolve().parents[1]), ALGOVERSE_OPEN="0")
    subprocess.run([sys.executable, "-m", "algoverse", "run", "--no-open", "--save", str(out), str(src)],
                   capture_output=True, env=env, stdin=subprocess.DEVNULL, timeout=120, check=True)
    events = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    main_fr = next(e["fr"] for e in events if e["k"] == "frame.enter")
    kinds = [(e["k"], e.get("how")) for e in events if e["k"] in ("exc.raise", "frame.exit", "exc.handled")]
    assert kinds[:5] == [("exc.raise", None)] + [("frame.exit", "unwind")] * 3 + [("exc.handled", None)]
    assert next(e for e in events if e["k"] == "exc.handled")["fr"] == main_fr
