"""A StringTokenizer is recorded as what it is: its text, its delimiters and how far it has read.

It reads the input of most competitive programs, and it was the only thing missing from
most small Java recordings.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.java import find_javac

pytestmark = pytest.mark.skipif(not find_javac(), reason="javac not found")

PROGRAM = """import java.util.StringTokenizer;

public class Main {
  public static void main(String[] args) {
    StringTokenizer st = new StringTokenizer("3 4 5");
    int total = 0;
    while (st.hasMoreTokens()) {
      total += Integer.parseInt(st.nextToken());
    }
    System.out.println(total);
  }
}
"""


def test_a_tokenizer_is_recorded_as_it_is_read(tmp_path):
    (tmp_path / "Main.java").write_text(PROGRAM, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "Main.java", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"12"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    assert not [e for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True

    made = [e for e in events if e["k"] == "obj.new" and e["type"]["name"] == "StringTokenizer"]
    assert len(made) == 1
    fields: dict[str, list] = {}
    for e in events:
        if e["k"] == "obj.mut" and e["oid"] == made[0]["oid"]:
            fields.setdefault(e["path"][0]["v"], []).append(e["v"].get("v"))
    assert fields["str"] == ["3 4 5"]
    assert fields["delimiters"] == [" \t\n\r\f"]
    assert fields["retDelims"] == [False]
    assert fields["currentPosition"] == [0, 1, 3, 5]
