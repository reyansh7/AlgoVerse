"""GdbSession.cmd_many: one write, one answer group per command, in order."""
from __future__ import annotations

import io

from algoverse.adapters.gdbmi import GdbSession


class _Pipe(io.BytesIO):
    def close(self) -> None:  # keep the bytes readable after the session is done
        pass


def _session(blobs: list[str]) -> tuple[GdbSession, _Pipe]:
    sess = GdbSession.__new__(GdbSession)
    stdin = _Pipe()
    sess.proc = type("P", (), {"stdin": stdin})()
    sess._token = 0
    sess.relayed = True  # the program's output is not under test here
    queue = list(blobs)
    sess._wait_prompt = lambda timeout=8.0: queue.pop(0) if queue else ""  # type: ignore[method-assign, misc, assignment]  # stub replaces the method and takes only what these tests pass
    return sess, stdin


def test_one_write_and_one_group_per_command() -> None:
    sess, stdin = _session([
        '1^done\n(gdb)\n',
        '=breakpoint-created,bkpt={number="2"}\n2^done,bkpt={number="2"}\n(gdb)\n',
        '3^error,msg="no such function"\n(gdb)\n',
    ])
    groups = sess.cmd_many(["-gdb-set a off", "-break-insert f", "-break-insert missing"])
    assert stdin.getvalue().decode().count("\n") == 3
    assert stdin.getvalue().decode().splitlines()[1].startswith("2-break-insert f")
    assert len(groups) == 3
    assert [g[-1]["cls"] for g in groups] == ["done", "done", "error"]
    assert len(groups[1]) == 2 and groups[1][0]["kind"] == "="  # its own notification stays with it
    assert groups[2][-1]["results"]["msg"] == "no such function"


def test_answers_in_one_blob_are_still_split_per_command() -> None:
    sess, _ = _session(['1^done\n(gdb)\n2^done\n(gdb)\n'])
    groups = sess.cmd_many(["-gdb-set a off", "-gdb-set b off"])
    assert [len(g) for g in groups] == [1, 1]


def test_a_silent_debugger_gives_empty_groups_not_a_crash() -> None:
    sess, _ = _session(['1^done\n(gdb)\n'])  # then nothing
    groups = sess.cmd_many(["-gdb-set a off", "-gdb-set b off", "-gdb-set c off"])
    assert len(groups) == 3
    assert groups[0][-1]["cls"] == "done"
    assert groups[1] == [] and groups[2] == []


def test_no_commands_sends_nothing() -> None:
    sess, stdin = _session([])
    assert sess.cmd_many([]) == []
    assert stdin.getvalue() == b""
