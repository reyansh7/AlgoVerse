"""The live link at program exit: a slow Studio gets the whole trace and is opened; a stalled one is given up on.

The wait used to be a fixed 15 seconds. A trace with more events than the link could send in that time (the
sort_heavy latency workload, 1.4 million events) was cut off, and Studio was never opened.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from algoverse.tracing import api

PROGRAM = """
import sys, time, webbrowser
from algoverse import trace
from algoverse.runtime import hub_client
from algoverse.tracing import api

post_seconds, mark, sent_path, hub_seconds = float(sys.argv[1]), sys.argv[2], sys.argv[3], float(sys.argv[4])

class Info:
    def studio_url(self, session_id):
        return "http://127.0.0.1:9/?session=" + session_id

calls = []

def post_lines(info, session_id, lines, **kwargs):
    calls.append(len(lines))
    with open(sent_path + ".sizes", "a", encoding="utf-8") as fh:
        fh.write(f"{len(lines)}\\n")
    if len(calls) > 1:  # the header goes through at once, as with a real hub
        time.sleep(post_seconds)
    with open(sent_path, "a", encoding="utf-8") as fh:
        fh.write("\\n".join(lines) + "\\n")

def ensure_hub():
    time.sleep(hub_seconds)  # a hub slow to start, while the program records
    return Info()

hub_client.ensure_hub = ensure_hub
hub_client.post_lines = post_lines
hub_client.health = lambda info: None
hub_client.launch_url = lambda url: url
webbrowser.open = lambda url, new=0: bool(open(mark, "w").write(url))
api._LIVE_STALL_S = 5.0

@trace
def work(n):
    total = 0
    for i in range(n):
        total += i
    return total

print(work(30000))
sys.exit(3)
"""


def _run(tmp_path: Path, post_seconds: float, hub_seconds: float = 0.0):
    script = tmp_path / "program.py"
    script.write_text(PROGRAM, encoding="utf-8")
    mark, sent = tmp_path / "opened", tmp_path / "sent.ndjson"
    env = {k: v for k, v in os.environ.items() if k != "ALGOVERSE_QUIET"}
    env.update(PYTHONPATH=str(Path(__file__).parents[1]), ALGOVERSE_OPEN="1")
    proc = subprocess.run([sys.executable, str(script), str(post_seconds), str(mark), str(sent), str(hub_seconds)], env=env,
                          capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
    events = [json.loads(line) for line in sent.read_text(encoding="utf-8").splitlines()] if sent.exists() else []
    return proc, mark, events


def test_a_slow_link_still_delivers_the_whole_trace_and_opens_studio(tmp_path: Path) -> None:
    # Each post is well inside the stall window; all of them together take longer than the old 15 second limit.
    proc, mark, events = _run(tmp_path, 1.2)
    assert (proc.returncode, proc.stdout) == (3, "449985000\n"), proc.stderr
    assert len(events) > 80_000, "too few posts for the delivery to outlast the old limit"
    assert events[-1]["k"] == "session.end" and events[-1]["events"] == len(events)
    assert mark.exists(), proc.stderr
    assert "did not finish sending" not in proc.stderr


def test_a_stalled_link_is_given_up_on_and_the_program_is_unaffected(tmp_path: Path) -> None:
    proc, mark, events = _run(tmp_path, 60.0)
    assert (proc.returncode, proc.stdout) == (3, "449985000\n"), proc.stderr
    assert "did not finish sending events" in proc.stderr
    assert not mark.exists()
    assert not events or events[-1]["k"] != "session.end"


def test_a_backlog_is_sent_in_parts_so_its_progress_can_be_seen(tmp_path: Path) -> None:
    # A hub that is slow to start leaves most of the trace waiting. Sent as one post, it would count as no
    # progress until all of it had arrived.
    proc, mark, events = _run(tmp_path, 0.0, hub_seconds=4.0)
    assert (proc.returncode, proc.stdout) == (3, "449985000\n"), proc.stderr
    sizes = [int(line) for line in (tmp_path / "sent.ndjson.sizes").read_text(encoding="utf-8").split()]
    assert max(sizes) <= 5000, sizes[:3]
    assert events[-1]["k"] == "session.end" and events[-1]["events"] == len(events)
    assert mark.exists(), proc.stderr


def test_the_stall_is_timed_from_the_last_batch_the_hub_accepted(monkeypatch) -> None:
    monkeypatch.setattr(api, "_LIVE_STALL_S", 2.0)
    link = api._LiveLink(None, False, time.perf_counter(), open_now=False)  # type: ignore[arg-type]  # drain() never reads the recording; no real one is needed
    release = threading.Event()

    def one_batch_then_nothing() -> None:
        release.wait(0.2)
        link.sent = 5000
        release.wait(30)

    link.thread = threading.Thread(target=one_batch_then_nothing, daemon=True)
    link.thread.start()
    started = time.monotonic()
    try:
        assert link.drain() is False
        waited = time.monotonic() - started
    finally:
        release.set()
    # 2.2 s: the batch at 0.2 s, then the whole window. Restarting the window when it ends would give 4 s.
    assert 2.1 <= waited < 3.2, waited


# The real hub, started by the recorder itself while the program's output is being watched.
LATE_HUB = """
import sys

# Compiled under no file name of the user's: the recorder must not take these stand-ins for the program.
exec(compile('''
import sys, time, webbrowser
from algoverse.runtime import hub_client
real = hub_client.ensure_hub

def ensure_hub(*args, **kwargs):
    time.sleep(0.5)  # the program is running by now
    return real(*args, **kwargs)

def open_browser(*args, **kwargs):
    sys.audit("os.startfile", "x", "open")  # opening a browser starts a process, as on Windows
    return True

hub_client.ensure_hub = ensure_hub
webbrowser.open = open_browser
''', "<stand-ins>", "exec"), {})
if sys.argv[2] == "cli":
    from algoverse.cli import main
    raise SystemExit(main(["run", sys.argv[1]]))
import runpy
runpy.run_path(sys.argv[1], run_name="__main__")  # its own file: these stand-ins are not the traced program
"""


@pytest.mark.parametrize("body, gaps", [
    ("", 0),
    ("import subprocess, sys\nsubprocess.run([sys.executable, '-c', 'pass'])\n", 1),
])
@pytest.mark.parametrize("mode", ["cli", "decorator"])
def test_only_the_programs_own_children_leave_a_gap(tmp_path: Path, mode: str, body: str, gaps: int) -> None:
    script = tmp_path / "program.py"
    source = f"import time\ntime.sleep(2)\n{body}print('done')\n"
    if mode == "decorator":  # live=True: Studio opens while the function is still running
        source = ("from algoverse import trace\n\n@trace(live=True)\ndef work():\n"
                  + "".join(f"    {line}\n" for line in source.splitlines()) + "\nwork()\n")
    script.write_text(source, encoding="utf-8")
    home = tmp_path / "home"
    launcher = tmp_path / "launch.py"
    launcher.write_text(LATE_HUB, encoding="utf-8")
    env = {k: v for k, v in os.environ.items() if k != "ALGOVERSE_QUIET"}
    env.update(PYTHONPATH=str(Path(__file__).parents[1]), ALGOVERSE_OPEN="1", ALGOVERSE_HOME=str(home),
               ALGOVERSE_HUB_IDLE="5")
    proc = subprocess.run([sys.executable, str(launcher), str(script), mode], env=env, capture_output=True, text=True,
                          timeout=120, stdin=subprocess.DEVNULL)
    assert (proc.returncode, proc.stdout) == (0, "done\n"), proc.stderr
    (sent,) = (home / "sessions").glob("*.avtrace")
    events = [json.loads(line) for line in sent.read_text(encoding="utf-8").splitlines()]
    found = [e["detail"] for e in events if e["k"] == "gap"]
    assert len(found) == gaps and all("another process" in d for d in found), found
    assert events[-1]["k"] == "session.end" and events[-1]["complete"] is (gaps == 0)
