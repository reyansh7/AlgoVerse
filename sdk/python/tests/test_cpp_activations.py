"""One call is one frame and one ``new`` is one object, however the lines are laid out."""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.cxx_relayout import planned

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")


def _trace(tmp_path, source: str, **env: str) -> list[dict]:
    (tmp_path / "t.cpp").write_text(source, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0", **env))
    assert run.returncode == 0, run.stderr
    return [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]


def _calls(events: list[dict], name: str) -> list[dict]:
    return [e for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == name]


def _made(events: list[dict], type_name: str) -> list[int]:
    return [e["oid"] for e in events if e["k"] == "obj.new" and e["type"]["name"] == type_name]


ONE_LINE_CONSTRUCTOR = """#include <iostream>
struct Node {
    int val;
    Node* next;
    Node(int v) { val = v; next = nullptr; }
};
int main() {
    Node* head = new Node(1);
    head->next = new Node(2);
    Node* b = new Node(3);
    std::cout << head->next->val + b->val << std::endl;
}
"""


@needs_cxx
def test_a_one_line_constructor_makes_one_object(tmp_path):
    events = _trace(tmp_path, ONE_LINE_CONSTRUCTOR)
    assert len(_made(events, "Node")) == 3, _made(events, "Node")


TWO_ON_A_LINE = """#include <iostream>
struct Node {
    int val;
    Node(int v) { val = v; }
};
int g = 0;
void add(int k) {
    g += k; }
int main() {
    Node* q = new Node(1); Node* r = new Node(2);
    add(1); add(2);
    std::cout << q->val + r->val + g << std::endl;
}
"""


@needs_cxx
def test_two_calls_on_one_line_are_two_frames(tmp_path):
    events = _trace(tmp_path, TWO_ON_A_LINE)
    built = _calls(events, "Node")
    assert len(built) == 2 and built[0]["fr"] != built[1]["fr"], built
    assert len(_made(events, "Node")) == 2, _made(events, "Node")
    added = _calls(events, "add")
    assert [a["v"]["v"] for e in added for a in e["args"] if a["name"] == "k"] == [1, 2], added
    stores = [(e["fr"], e["v"]["v"]) for e in events if e["k"] == "var.set" and e["name"] == "g" and e["v"]["v"]]
    assert stores == [(added[0]["fr"], 1), (added[1]["fr"], 3)], stores


ALLOCATIONS_ON_ONE_LINE = """#include <iostream>
struct Node {
    int val;
    Node(int v) { val = v; }
};
int main() {
    Node* p = new Node(1); p = new Node(2);
    Node* keep[3] = {};
    for (int i = 0; i < 3; i++) keep[i] = new Node(i);
    for (int i = 0; i < 2; i++) {
        p = new Node(10 + i);
    }
    std::cout << p->val + keep[2]->val << std::endl;
}
"""


@needs_cxx
def test_every_allocation_on_a_shared_or_repeated_line_is_one_object(tmp_path):
    events = _trace(tmp_path, ALLOCATIONS_ON_ONE_LINE)
    made = [(e["oid"], e["loc"]["l"], e["snap"].get("attrs")) for e in events
            if e["k"] == "obj.new" and e["type"]["name"] == "Node"]
    assert len(_made(events, "Node")) == 7, (made, [e for e in events if e["k"] == "gap"])


LOOP_ENDING_ITS_BODY_WITH_A_BRACE = """#include <iostream>
int gcd(int a, int b) {
    while (b) {
        int t = a % b; a = b; b = t; }
    return a;
}
int main() {
    std::cout << gcd(1071, 462) << std::endl;
}
"""


@needs_cxx
def test_a_loop_going_round_is_not_a_new_call(tmp_path):
    events = _trace(tmp_path, LOOP_ENDING_ITS_BODY_WITH_A_BRACE)
    assert len(_calls(events, "gcd")) == 1, _calls(events, "gcd")


LOCAL_OF_A_TURN = """#include <iostream>
int main() {
    int total = 0;
    for (int t = 0; t < 3; t++) {
        int found;
        static int turns;
        static int
            split;
        turns++;
        split++;
        if (t == 0) found = 42;
        total += t;
    }
    std::cout << total << std::endl;
}
"""


@needs_cxx
def test_a_local_of_one_turn_is_not_shown_again_on_the_next(tmp_path):
    events = _trace(tmp_path, LOCAL_OF_A_TURN)
    found = [e["v"]["v"] for e in events if e["k"] == "var.set" and e["name"] == "found" and e["v"]["t"] == "int"]
    assert found == [42]
    turns = [e["v"].get("v") for e in events if e["k"] == "var.set" and e["name"] == "turns"]
    kept = turns[turns.index(1):]  # once set, it keeps its value from turn to turn
    assert None not in kept and kept == sorted(kept) and set(kept) == {1, 2, 3}, turns
    split = [e["v"].get("v") for e in events if e["k"] == "var.set" and e["name"] == "split"]
    held = split[split.index(1):]  # declared over two lines, it is as static as the other
    assert None not in held and held == sorted(held), split


CATCH_NAMED_LIKE_A_LOCAL = """#include <iostream>
int main() {
    int total = 0;
    try {
        int e = 1;
        total += e;
        throw 50;
    } catch (int e) {
        total += e;
        total += e;
    }
    std::cout << total << std::endl;
}
"""


@needs_cxx
def test_a_caught_value_whose_name_was_used_before_is_shown(tmp_path):
    events = _trace(tmp_path, CATCH_NAMED_LIKE_A_LOCAL)
    named = [e for e in events if e["k"] in ("var.set", "var.del") and e["name"] == "e"]
    assert named[-1]["k"] == "var.del" or named[-1]["v"]["v"] == 50, named
    assert 50 in [e["v"]["v"] for e in named if e["k"] == "var.set"], named


def test_a_program_that_can_see_where_it_was_compiled_from_is_not_split():
    crowded = "int main() { int a = 0; a++; a++; return a; }\n"
    assert planned(crowded) is not None
    assert planned(crowded.replace("a++; a++;", "a++; a++; puts(__BASE_FILE__);")) is None


ONE_LINE_FUNCTION_WITH_A_LOOP = """#include <iostream>
int g = 0;
void fill() { for (int i = 0; i < 3; i++) g += i; }
int main() {
    fill();
    std::cout << g << std::endl;
}
"""


@needs_cxx
def test_a_loop_inside_a_one_line_function_stays_in_one_call(tmp_path):
    events = _trace(tmp_path, ONE_LINE_FUNCTION_WITH_A_LOOP)
    assert len(_calls(events, "fill")) == 1, _calls(events, "fill")


LOOPS_CLOSING_THE_BODY = """#include <iostream>
int g = 0;
void spin() {
    for (;;)
        if (++g % 3 == 0) break; }
void jump() {
again:
    if (++g % 3 != 0) goto again; }
#define FOREVER for (;;)
void macro() {
    FOREVER
        if (++g % 3 == 0) break; }
int main() {
    spin();
    jump();
    macro();
    std::cout << g << std::endl;
}
"""


@needs_cxx
def test_a_loop_that_ends_where_its_function_does_is_one_call(tmp_path):
    events = _trace(tmp_path, LOOPS_CLOSING_THE_BODY)
    assert {name: len(_calls(events, name)) for name in ("spin", "jump", "macro")} == {"spin": 1, "jump": 1, "macro": 1}


def _values(events: list[dict], name: str) -> list:
    return [e["v"].get("v") for e in events if e["k"] == "var.set" and e["name"] == name]


LAST_STATEMENT_OF_A_LOOP = """#include <iostream>
int g = 0;
void add() {
    int i = 0;
    while (i < 4)
        g += ++i; }
int main() {
    add();
    std::cout << g << std::endl;
}
"""


@needs_cxx
def test_a_loop_on_the_closing_line_is_followed_to_its_end(tmp_path):
    events = _trace(tmp_path, LAST_STATEMENT_OF_A_LOOP)
    assert [v for v in _values(events, "g") if v] == [1, 3, 6, 10], _values(events, "g")


OPERATOR_ON_THE_CLOSING_LINE = """#include <iostream>
struct Sum {
    int v = 0;
    Sum& operator+=(int k) {
        v += k;
        return *this;
    }
};
Sum total;
void add(int k) {
    total += k; }
int main() {
    add(2);
    std::cout << total.v << std::endl;
}
"""


@needs_cxx
def test_an_operator_run_by_the_closing_line_is_recorded(tmp_path):
    events = _trace(tmp_path, OPERATOR_ON_THE_CLOSING_LINE)
    assert len(_calls(events, "operator+=")) == 1, [e["fn"]["name"] for e in events if e["k"] == "frame.enter"]
