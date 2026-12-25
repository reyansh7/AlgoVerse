"""A file too large to be copied into the recording is still read line by line."""
from __future__ import annotations

from algoverse import trace


def test_a_loop_on_one_line_of_a_very_large_file_records_every_turn(tmp_path):
    path = tmp_path / "large.py"
    filler = "# " + "x" * 98 + "\n"
    path.write_text(filler * 21_000 + "def count():\n    x = 0\n    while x < 3: x += 1\n    return x\n",
                    encoding="utf-8")
    assert path.stat().st_size > 2_000_000
    scope: dict = {}
    exec(compile(path.read_text(encoding="utf-8"), str(path), "exec"), scope)
    assert trace(open=False)(scope["count"])() == 3
    events = list(trace.last.events())
    assert [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "x"] == [0, 1, 2, 3]
