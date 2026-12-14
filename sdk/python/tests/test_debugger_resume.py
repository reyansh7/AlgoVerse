"""A step and the next stop's queries go to the debugger in one write."""
from __future__ import annotations

import sys
from pathlib import Path

from algoverse.adapters.gdbmi import GdbSession, last_error, last_stop

# Answers each command in order; the value it reports counts the steps taken so far.
FAKE = r"""
import sys
steps = 0
log = open(sys.argv[1], "a")
sys.stdout.write("(gdb) \n"); sys.stdout.flush()
for line in sys.stdin:
    token = line[:len(line) - len(line.lstrip("0123456789"))]
    command = line[len(token):].strip()
    log.write(command + "\n"); log.flush()
    if command == "-exec-next":
        steps += 1
        sys.stdout.write(token + "^running\n(gdb) \n*stopped,reason=\"end-stepping-range\"\n(gdb) \n")
    elif command == "-exec-finish":
        sys.stdout.write(token + "^error,msg=\"outermost frame\"\n(gdb) \n")
    elif command == "-broken":
        sys.stdout.write(token + "^error,msg=\"no symbol\"\n(gdb) \n")
    else:
        sys.stdout.write(token + "^done,value=\"%d\"\n(gdb) \n" % steps)
    sys.stdout.flush()
    if command == "-gdb-exit":
        break
"""


def _session(tmp_path: Path) -> tuple[GdbSession, Path]:
    fake, sent = tmp_path / "fake_gdb.py", tmp_path / "sent.txt"
    fake.write_text(FAKE, encoding="utf-8")
    sess = GdbSession(gdb="gdb", binary=tmp_path / "a.out", launch=[sys.executable, str(fake), str(sent)])
    sess.start()
    return sess, sent


def _value(sess: GdbSession, command: str) -> str:
    return sess.ready[command]["results"]["value"]


def test_queued_queries_are_answered_at_the_new_stop(tmp_path):
    sess, _ = _session(tmp_path)
    records = sess.resume("-exec-next", ["-a", "-broken"])
    assert last_stop(records) is not None
    assert last_error(records) is None  # a failed query is not a failed step
    assert _value(sess, "-a") == "1"
    assert sess.ready["-broken"]["cls"] == "error"
    sess.close()


def test_a_failed_step_is_reported_as_one(tmp_path):
    sess, _ = _session(tmp_path)
    records = sess.resume("-exec-finish", ["-a"])
    assert last_error(records) == "outermost frame" and last_stop(records) is None
    sess.close()


def test_prefetch_asks_only_what_the_step_did_not_bring(tmp_path):
    sess, sent = _session(tmp_path)
    sess.resume("-exec-next", ["-a"])
    sess.prefetch(["-a", "-b"])
    assert _value(sess, "-a") == _value(sess, "-b") == "1"
    sess.close()
    assert sent.read_text().split().count("-a") == 1
