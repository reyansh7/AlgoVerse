"""Reusing GDB's answers while memory is unchanged must not change what is recorded."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from typing import Any

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_memo import ReadMemo, root_of

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


@pytest.mark.parametrize(("expr", "root"), [
    ("*((Node *) 0x1f00)", "*((Node *) 0x1f00)"),
    ("(((TrieNode *) 0x1f00)->children)._M_h._M_element_count", "*((TrieNode *) 0x1f00)"),
    ("((std::__detail::_Hash_node_base*)0x1f00)->_M_nxt", "*((std::__detail::_Hash_node_base*)0x1f00)"),
    ("(*(std::pair<char const, T*>*)(0x1f00 + sizeof(std::__detail::_Hash_node_base))).first",
     "*((std::pair<char const, T*>*)(0x1f00 + sizeof(std::__detail::_Hash_node_base)))"),
    ("*(std::pair<int const, int>*)((std::_Rb_tree_node<std::pair<int const, int> >*)0x1f00)->_M_storage._M_storage",
     "*((std::_Rb_tree_node<std::pair<int const, int> >*)0x1f00)"),
])
def test_an_expression_reached_from_one_address_is_kept(expr, root):
    assert root_of(expr) == root


@pytest.mark.parametrize("expr", [
    "head->next",                                      # a local: another frame, another object
    "((int *) 0x1f00)[i]",                             # an index that changes
    "((Node *) 0x1f00)->next->val",                    # a second address, read from memory
    "((Node *) 0x1f00)->next == (Node *) 0x2f00",
    "*((int *) 0x1f00)@8",
    "*((Box *) 0x1f00)->items",
])
def test_an_expression_that_depends_on_more_is_not(expr):
    assert root_of(expr) is None


class Debugger:
    """Answers reads from ``memory`` and layout questions for one eight-byte object at 0x1000."""

    def __init__(self) -> None:
        self.ready: dict[str, dict[str, Any]] = {}
        self.moves = 0
        self.memory = bytearray(8)

    def prefetch(self, commands: list[str]) -> None:
        for command in commands:
            self.ready.setdefault(command, self.answer(command))

    def answer(self, command: str) -> dict[str, Any]:
        if command.startswith("-data-read-memory-bytes"):
            _, start, size = command.split()
            at = int(start, 16) - 0x1000
            return {"cls": "done", "results": {"memory": [
                {"begin": start, "offset": "0x0", "contents": self.memory[at : at + int(size)].hex()}]}}
        return {"cls": "done", "results": {"value": "{4096, 8, 4096, 4}" if "sizeof" in command else "7"}}


def _stop_again(memo: ReadMemo, gdb: Debugger, command: str) -> dict[str, Any] | None:
    gdb.moves += 1
    gdb.ready = {}
    memo.serve("main", [command], gdb)
    return gdb.ready.get(command)


def _kept(value: str, mode: str = "on") -> tuple[ReadMemo, Debugger, str]:
    memo, gdb = ReadMemo(mode), Debugger()
    expr, command = "((Node *) 0x1000)->val", "-data-evaluate-expression val"
    memo.note(("main", command), expr, {"cls": "done", "results": {"value": value}}, gdb.moves)
    reads = memo.before_moving(gdb)
    memo.moved([gdb.answer(r) for r in reads], reads)
    return memo, gdb, command


@pytest.mark.parametrize(("layout", "asked_again"), [
    ("{4096, 8, 4096, 4}", False),  # inside its object, whose address is in the question: it cannot move
    ("{4096, 8, 8192, 4}", True),  # behind a reference member: it can be another one next time
])
def test_where_a_value_lies_is_asked_again_only_when_it_can_change(layout, asked_again):
    memo, gdb = ReadMemo("on"), Debugger()
    sent: list[str] = []

    def prefetch(commands: list[str]) -> None:
        sent.extend(commands)
        for command in commands:
            gdb.ready[command] = {"cls": "done", "results": {"value": layout}}

    gdb.prefetch = prefetch  # type: ignore[method-assign]
    for _ in range(2):
        memo.note(("main", "-data-evaluate-expression val"), "((Node *) 0x1000)->val",
                  {"cls": "done", "results": {"value": "7"}}, gdb.moves)
        sent.clear()
        reads = memo.before_moving(gdb)
        assert reads and all(r.startswith("-data-read-memory-bytes") for r in reads)
        memo.moved([], [])  # nothing came back: the value is not kept and is asked afresh next time
        gdb.moves += 1
        gdb.ready = {}
    assert bool(sent) is asked_again


def test_an_answer_is_reused_only_while_its_bytes_are_the_same():
    memo, gdb, command = _kept("7")
    assert memo.split("main", [command]) == ([], ["-data-read-memory-bytes 0x1000 8"])
    served = _stop_again(memo, gdb, command)
    assert served is not None and served["results"]["value"] == "7"

    gdb.memory[5] = 1  # elsewhere in the object the value is read from
    assert _stop_again(memo, gdb, command) is None
    assert memo.split("main", [command]) == ([command], []), "it is asked of GDB again"


def test_another_function_does_not_get_the_answer():
    memo, _, command = _kept("7")
    assert memo.split("solve", [command]) == ([command], [])


@pytest.mark.parametrize("value", [
    '0x55d1 "abc"', '{name = 0x55d1 "abc"}', "{ref = @0x55d1: 4}", "{static count = 3, val = 1}",
    "{<Base> = {x = 1}, _vptr.D = 0x40 <vtable for D+16>}", "<error: Cannot access memory>",
])
def test_an_answer_that_shows_something_stored_elsewhere_is_not_kept(value):
    memo, _, command = _kept(value)
    assert memo.split("main", [command]) == ([command], [])


def test_memory_that_cannot_be_read_gives_no_answer():
    memo, gdb, command = _kept("7")
    gdb.answer = lambda command: {"cls": "error", "results": {"msg": "Unable to read memory."}}  # type: ignore[method-assign]
    assert _stop_again(memo, gdb, command) is None


ALIASES = """#include <iostream>
struct Node { int val; Node* next; };
int main() {
    Node* head = nullptr;
    for (int i = 0; i < 4; i++) head = new Node{i, head};
    Node* alias = head->next;
    int total = 0;
    total += 1;
    total += 1;
    alias->val = 50;
    total += 1;
    total += 1;
    Node* gone = head;
    head = head->next;
    delete gone;
    total += 1;
    Node* again = new Node{99, head};
    total += 1;
    head = again;
    total += 1;
    total += 1;
    std::cout << total << alias->val << head->val << std::endl;
}
"""


def _recorded(tmp_path, mode: str) -> tuple[list[str], str]:
    (tmp_path / "t.cpp").write_text(ALIASES, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0", ALGOVERSE_CXX_MEMO=mode))
    assert run.returncode == 0 and run.stdout.split() == [b"85099"], run.stderr
    events = []
    for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()[1:]:
        event = json.loads(line)
        for key in ("t", "ms", "duration", "ts"):
            event.pop(key, None)
        events.append(re.sub(r"0x[0-9a-f]{3,}|av-bench-[\w-]+", "X", json.dumps(event, sort_keys=True)))
    return events, run.stderr.decode("utf-8", "replace")


@needs_cxx
def test_writes_through_an_alias_and_reused_addresses_are_recorded_the_same(tmp_path):
    asked, _ = _recorded(tmp_path, "off")
    checked, said = _recorded(tmp_path, "check")
    reused, _ = _recorded(tmp_path, "on")
    count = re.search(r"algoverse-memo-checked: (\d+)", said)
    assert count and int(count[1]) > 20, "no answer was reused, so this proved nothing"
    assert "algoverse-memo-mismatch" not in said
    assert asked == checked == reused
    assert any('"v": 50' in event for event in reused) and any('"v": 99' in event for event in reused)
