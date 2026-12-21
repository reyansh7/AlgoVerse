"""The program's stdout and stderr are kept in the recording, and the terminal sees the same bytes."""
from __future__ import annotations

import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from algoverse import trace
from algoverse.ir.output import CAP, OutputCapture, Tee, splice_into_file

ROOT = Path(__file__).resolve().parents[1]


def _written(capture: OutputCapture) -> list[tuple[str, str, dict]]:
    out: list[tuple[str, str, dict]] = []
    capture.write_to(lambda k, p, f: out.append((k, p, f)))
    return out


def test_both_streams_become_observed_x_io_events():
    cap = OutputCapture()
    cap.feed("stdout", "a\n")
    cap.feed("stderr", b"b\n")
    cap.feed("stdout", "c")
    events = _written(cap)
    assert [(k, p, f["stream"], f["text"], f["bytes"]) for k, p, f in events] == [
        ("x-io", "observed", "stdout", "a\nc", 3),
        ("x-io", "observed", "stderr", "b\n", 2),
    ]


def test_a_stream_that_was_never_written_has_no_event():
    cap = OutputCapture()
    cap.feed("stderr", "only\n")
    assert [f["stream"] for _, _, f in _written(cap)] == ["stderr"]
    assert not OutputCapture().any()


def test_a_stream_over_the_cap_is_cut_and_a_gap_says_so():
    cap = OutputCapture(cap=10)
    cap.feed("stdout", "0123456789ABCDEF")
    (io_event, gap) = _written(cap)
    assert io_event[2]["text"] == "0123456789" and io_event[2]["truncated"] is True and io_event[2]["bytes"] == 16
    assert gap[0] == "gap" and gap[2]["reason"] == "max_bytes" and gap[2]["scope"] == "values"
    assert "16" in gap[2]["detail"] and "10" in gap[2]["detail"]


def test_a_cut_inside_a_character_is_not_reported_as_bad_text():
    cap = OutputCapture(cap=4)
    cap.feed("stdout", "abc\u2713")  # the check mark is three bytes; the cap falls inside it
    (io_event, _gap) = _written(cap)
    assert io_event[2]["text"] == "abc" and "lossy" not in io_event[2]


def test_bytes_that_are_not_utf8_are_replaced_and_marked_lossy():
    cap = OutputCapture()
    cap.feed("stdout", b"ok\xff\xfe!")
    ((_k, _p, fields),) = _written(cap)
    assert fields["text"] == "ok\ufffd\ufffd!" and fields["lossy"] is True and fields["bytes"] == 5


def test_a_real_replacement_character_is_not_called_lossy():
    cap = OutputCapture()
    cap.feed("stdout", "\ufffd")
    ((_k, _p, fields),) = _written(cap)
    assert "lossy" not in fields


def test_tee_passes_everything_on_and_keeps_a_copy():
    inner = io.StringIO()
    cap = OutputCapture()
    tee = Tee(inner, "stdout", cap)
    assert tee.write("hello\n") == 6
    tee.writelines(["x", "y"])
    assert inner.getvalue() == "hello\nxy"
    assert cap.text("stdout")[0] == "hello\nxy"
    assert tee.getvalue() == "hello\nxy"  # any other attribute is the real stream's own


def test_tee_does_not_keep_a_copy_of_a_write_that_failed():
    class Broken(io.StringIO):
        def write(self, s):  # noqa: ANN001
            raise OSError("closed pipe")

    cap = OutputCapture()
    with pytest.raises(OSError):
        Tee(Broken(), "stdout", cap).write("lost")
    assert not cap.any()


def _plain_trace(path: Path, *, complete: bool = True) -> None:
    lines = [
        {"seq": 0, "k": "session", "t": 0, "p": "observed"},
        {"seq": 1, "k": "line", "t": 1, "p": "observed"},
        {"seq": 2, "k": "session.end", "t": 5, "p": "observed", "outcome": "return", "complete": complete, "events": 3, "dropped": 0, "exit_code": 0},
    ]
    path.write_text("\n".join(json.dumps(x) for x in lines) + "\n", encoding="utf-8")


def test_splice_puts_the_events_before_session_end_and_renumbers_it(tmp_path):
    path = tmp_path / "t.avtrace"
    _plain_trace(path)
    cap = OutputCapture()
    cap.feed("stdout", "out\n")
    cap.feed("stderr", "err\n")
    assert splice_into_file(path, cap) is True
    rows = [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines()]
    assert [r["seq"] for r in rows] == [0, 1, 2, 3, 4]
    assert [r["k"] for r in rows] == ["session", "line", "x-io", "x-io", "session.end"]
    assert rows[-1]["events"] == 5 and rows[-1]["complete"] is True
    assert rows[2]["text"] == "out\n" and rows[3]["text"] == "err\n"


def test_splice_of_a_cut_stream_makes_the_recording_incomplete(tmp_path):
    path = tmp_path / "t.avtrace"
    _plain_trace(path)
    cap = OutputCapture(cap=3)
    cap.feed("stdout", "abcdef")
    assert splice_into_file(path, cap)
    rows = [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines()]
    assert [r["k"] for r in rows][-3:] == ["x-io", "gap", "session.end"]
    assert rows[-1]["complete"] is False and rows[-1]["events"] == len(rows)


def test_splice_adds_a_note_when_the_output_could_not_be_copied(tmp_path):
    path = tmp_path / "t.avtrace"
    _plain_trace(path)
    assert splice_into_file(path, OutputCapture(), note=("output_not_captured", "ran on a terminal"))
    rows = [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines()]
    assert rows[-2]["k"] == "diag" and rows[-2]["code"] == "output_not_captured" and rows[-2]["level"] == "info"


def test_splice_leaves_a_file_that_does_not_end_in_session_end_alone(tmp_path):
    path = tmp_path / "t.avtrace"
    path.write_text('{"seq":0,"k":"session","t":0,"p":"observed"}\n', encoding="utf-8")
    cap = OutputCapture()
    cap.feed("stdout", "x")
    before = path.read_bytes()
    assert splice_into_file(path, cap) is False
    assert path.read_bytes() == before


def _printing(n):
    print("hello", n)
    sys.stderr.write("careful\n")
    print("no newline", end="")
    return n + 1


def test_a_traced_function_records_what_it_printed_and_still_prints_it(capsys):
    result = trace(open=False)(_printing)(3)
    assert result == 4
    shown = capsys.readouterr()
    assert shown.out == "hello 3\nno newline"
    assert shown.err == "careful\n"
    events = list(trace.last.events())
    io_events = {e["stream"]: e for e in events if e["k"] == "x-io"}
    assert io_events["stdout"]["text"] == "hello 3\nno newline" and io_events["stderr"]["text"] == "careful\n"
    assert all(e["p"] == "observed" for e in io_events.values())
    assert events[-1]["k"] == "session.end" and events[-1]["complete"] is True
    assert max(e["seq"] for e in io_events.values()) < events[-1]["seq"]


def test_the_real_streams_are_back_after_the_run(capsys):
    before = (sys.stdout, sys.stderr)
    trace(open=False)(_printing)(1)
    assert (sys.stdout, sys.stderr) == before
    capsys.readouterr()


def test_a_function_that_prints_nothing_records_no_output_events():
    trace(open=False)(lambda: 1)()
    assert [e for e in trace.last.events() if e["k"] == "x-io"] == []


def test_output_over_the_cap_makes_the_python_recording_incomplete(capsys):
    def noisy():
        sys.stdout.write("x" * (CAP + 10))

    trace(open=False)(noisy)()
    capsys.readouterr()
    events = list(trace.last.events())
    assert any(e["k"] == "gap" and e["reason"] == "max_bytes" for e in events)
    assert events[-1]["complete"] is False
    ((io_event,),) = [[e for e in events if e["k"] == "x-io"]]
    assert len(io_event["text"]) == CAP and io_event["bytes"] == CAP + 10


def _cli(args: list[str], **kw):
    env = {**os.environ, "PYTHONPATH": str(ROOT), "ALGOVERSE_OPEN": "0", "PYTHONIOENCODING": "utf-8"}
    return subprocess.run([sys.executable, "-m", "algoverse", *args], capture_output=True, env=env, timeout=120, **kw)


def test_cli_run_prints_the_same_bytes_and_exit_status_as_the_untraced_program(tmp_path):
    script = tmp_path / "prog.py"
    script.write_text(
        "import sys\n"
        "def f(n):\n"
        "    print('value', n)\n"
        "    sys.stderr.write('warn\\n')\n"
        "    return n\n"
        "print('h\\u00e9llo')\n"
        "f(2)\n"
        "sys.stdout.write('tail')\n"
        "sys.exit(7)\n",
        encoding="utf-8",
    )
    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    plain = subprocess.run([sys.executable, str(script)], capture_output=True, env=env, timeout=60)
    saved = tmp_path / "prog.avtrace"
    traced = _cli(["run", str(script), "--save", str(saved)])
    assert (traced.returncode, traced.stdout) == (plain.returncode, plain.stdout)
    assert traced.stderr.endswith(plain.stderr)  # the tracer may add its own notices before it
    rows = [json.loads(x) for x in saved.read_text(encoding="utf-8").splitlines()]
    io_events = {r["stream"]: r["text"] for r in rows if r["k"] == "x-io"}
    assert io_events["stdout"].replace("\r\n", "\n") == plain.stdout.decode("utf-8").replace("\r\n", "\n")
    assert io_events["stderr"].replace("\r\n", "\n") == plain.stderr.decode("utf-8").replace("\r\n", "\n")


def _run_traced(tmp_path: Path, source: str) -> list[dict]:
    script = tmp_path / "child.py"
    script.write_text(source, encoding="utf-8")
    out = tmp_path / "child.avtrace"
    proc = subprocess.run(
        [sys.executable, "-m", "algoverse", "run", str(script), "--no-open", "--save", str(out)],
        stdin=subprocess.DEVNULL, capture_output=True, text=True, cwd=ROOT, env={**os.environ, "ALGOVERSE_OPEN": "0"},
    )
    assert proc.returncode == 0, proc.stderr
    return [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines() if line.strip()]


def test_a_child_process_that_writes_to_the_terminal_makes_the_recording_incomplete(tmp_path: Path):
    """What a child writes straight to the shared terminal never passes the wrapper: say so."""
    events = _run_traced(tmp_path, "import os\nprint('parent')\nos.system('echo child')\n")
    gaps = [e for e in events if e["k"] == "gap"]
    assert any("another process" in g.get("detail", "") for g in gaps), gaps
    assert events[-1]["complete"] is False
    assert [e["text"] for e in events if e["k"] == "x-io" and e["stream"] == "stdout"] == ["parent\n"]


def test_a_program_that_starts_no_process_stays_complete(tmp_path: Path):
    events = _run_traced(tmp_path, "print('alone')\n")
    assert not [e for e in events if e["k"] == "gap"]
    assert events[-1]["complete"] is True
