"""While a constructor runs, a member it has not yet set is not a value of the program."""
from __future__ import annotations

import json
import os
import subprocess
import sys

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.gdbmi import constructor_lines, member_initialisers

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")

PROGRAM = """#include <iostream>
struct Node {
    int key;
    Node* next;
    Node(int k = 0) : key(k), next(nullptr) {}
};
struct Box {
    int cap;
    int used = 0;
    Node* head;
    Node* tail;
    Box(int c)
        : cap(c) {
        head = new Node(1);
        tail = new Node(2);
        head->next = tail;
    }
};
int main() {
    Box b(3);
    b.used += 1;
    std::cout << b.head->next->key << b.cap << b.used << std::endl;
}
"""


@needs_cxx
def test_members_are_recorded_only_once_the_constructor_has_set_them(tmp_path):
    (tmp_path / "t.cpp").write_text(PROGRAM, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"231"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    assert not [e for e in events if e["k"] == "gap"]

    types = {e["oid"]: e["type"]["name"] for e in events if e["k"] == "obj.new"}
    written: dict[tuple[int, str], list] = {}
    for e in events:
        if e["k"] == "obj.mut" and e["op"] == "attr.set":
            written.setdefault((e["oid"], e["path"][0]["v"]), []).append(e["v"])

    nodes = sorted(oid for oid, name in types.items() if name == "Node")
    assert len(nodes) == 2, "a pointer read before it was set was followed to an object that is not there"
    (box,) = [oid for oid, name in types.items() if name == "Box"]
    assert written[box, "cap"] == [{"t": "int", "v": 3}]
    assert written[box, "used"] == [{"t": "int", "v": 0}, {"t": "int", "v": 1}]
    assert [v["t"] for v in written[box, "head"]] == ["ref"]
    assert [v["t"] for v in written[box, "tail"]] == ["ref"]
    assert [written[n, "key"] for n in nodes] == [[{"t": "int", "v": 1}], [{"t": "int", "v": 2}]]
    assert written[nodes[0], "next"] == [{"t": "none"}, {"t": "ref", "oid": nodes[1]}]


NESTED = """#include <iostream>
#include <memory>
struct Node {
    int key;
    Node(int k) : key(k) {}
};
struct Base {
    int low;
    Base(int v) : low(v) {}
};
struct Holder : Base {
    Node first;
    int size;
    Node* head;
    Holder()
        : Base(1),
          first(7),
          size(0),
          head(nullptr) {
        size += 0;
        size += 0;
        head = &first;
    }
};
int main() {
    std::unique_ptr<Holder> h(new Holder());
    std::cout << h->low << h->first.key << h->size << h->head->key << std::endl;
}
"""


@needs_cxx
def test_an_inner_constructor_returning_does_not_hide_what_the_outer_one_set(tmp_path):
    (tmp_path / "t.cpp").write_text(NESTED, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"1707"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    (holder,) = [e["oid"] for e in events if e["k"] == "obj.new" and e["type"]["name"] == "Holder"]
    seen: dict[str, int] = {}
    body = None
    for index, e in enumerate(events):
        if e["k"] == "line" and e["loc"]["l"] == 22 and body is None:
            body = index  # the second statement of the body is about to run
        if e["k"] == "obj.mut" and e["oid"] == holder and e["op"] == "attr.set":
            seen.setdefault(e["path"][0]["v"], index)
    assert body is not None
    late = [name for name in ("low", "size", "head") if seen.get(name, len(events)) > body]
    assert not late, f"set by the initialiser list and still not shown in the body: {late}"


@pytest.mark.parametrize("line, members", [
    ("    Box(int c) : cap(c), head{nullptr} {", {"Box", "cap", "head"}),
    ("          size(0),", {"size"}),
    ("        : ns::Base(1)", set()),
    ("        build(1, 0, n - 1);", set()),
    ("        std::sort(v.begin(), v.end())", set()),
])
def test_names_an_initialiser_line_sets(line, members):
    assert member_initialisers(line) == members


ALLOCATED = """#include <iostream>
struct Node {
    int key, val;
    Node* prev;
    Node* next;
    Node(int k = 0, int v = 0) : key(k), val(v), prev(nullptr), next(nullptr) {}
};
class List {
public:
    Node* head;
    List() {
        head = new Node();
        head->next = new Node(1);
    }
    ~List() {
        delete head;
    }
    void add(int k) {
        Node* nn = new Node(k, k);
        nn->next = head->next;
        head->next = nn;
    }
};
int main() {
    List list;
    list.add(2);
    std::cout << list.head->next->key << std::endl;
}
"""


@needs_cxx
def test_an_object_seen_inside_its_constructor_is_one_object(tmp_path):
    (tmp_path / "t.cpp").write_text(ALLOCATED, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"2"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    assert any(e["k"] == "frame.enter" and e["fn"]["name"] == "Node" for e in events), "the constructor was not entered"
    made = [e["oid"] for e in events if e["k"] == "obj.new" and e["type"]["name"] == "Node"]
    assert len(made) == 3, f"the program made three nodes, the recording holds {len(made)}"


BUILT = """#include <iostream>
struct Sieve {
    int n;
    int sum;
    Sieve(int k) : n(k), sum(0) {
        for (int i = 0; i < n; i++) {
            sum += i;
        }
    }
};
int main() {
    Sieve* p = new Sieve(3);
    Sieve s{4};
    std::cout << s.sum << p->sum << std::endl;
}
"""


@needs_cxx
def test_every_run_of_a_constructor_with_a_body_is_recorded(tmp_path):
    (tmp_path / "t.cpp").write_text(BUILT, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"63"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    turns = sum(e["k"] == "line" and e["loc"]["l"] == 7 for e in events)
    assert turns == 7 or not events[-1]["complete"], f"the body ran 7 times, {turns} recorded, and the run claims to be complete"
    assert turns == 7


@pytest.mark.parametrize("source, runs", [
    ("struct A {\n    int n;\n    A(int k) : n(k) {}\n};", False),
    ("struct A {\n    int n; A* next;\n    A() : n{0}, next(nullptr) { }\n};", False),
    ("struct A {\n    std::vector<int> t;\n    A(int n) : t(n + 1, 0) {\n        // nothing\n    }\n};", False),
    ("struct A {\n    A(const A&) = default;\n    ~A() { x = 0; }\n};", False),
    ("struct A {\n    int n;\n    A(int k) : n(k) { n++; }\n};", True),
    ("class A : public B {\n    A(int k) noexcept : B(k), n{k} {\n        fill();\n    }\n};", True),
    ("struct A {\n    int h;\n    A(int k) : h(hashed(k)) {}\n};", True),
    ("struct A { A(int); };\nA::A(int k) {\n    build(k);\n}", True),
    ("int f() {\n    if (x == A(1)) { y(); }\n}", False),
])
def test_which_constructors_have_code_to_step_through(source, runs):
    assert bool(constructor_lines(source.split("\n"), {"hashed"})) is runs


RETURNED = """#include <iostream>
struct Node {
    int sum;
    Node(int k) : sum(0) {
        for (int i = 0; i < k; i++) {
            sum += i;
        }
    }
};
struct Sieve {
    int sum;
    Sieve(int k) : sum(k) {
        sum += 1;
    }
};
Node* make(bool wanted) {
    if (wanted) return new Node(3);
    return nullptr;
}
Sieve sieve() {
    return Sieve{4};
}
Sieve braced() {
    return {5};
}
Sieve converted(int k) {
    return k;
}
int main() {
    Node* p = make(true);
    Sieve s = sieve();
    Sieve t = braced();
    Sieve u = converted(6);
    std::cout << p->sum << s.sum << t.sum << u.sum << std::endl;
}
"""


@needs_cxx
def test_a_constructor_run_by_a_return_is_recorded(tmp_path):
    (tmp_path / "t.cpp").write_text(RETURNED, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"3567"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    ran = [sum(e["k"] == "line" and e["loc"]["l"] == number for e in events) for number in (6, 13)]
    assert ran == [3, 3], f"lines 6 and 13 ran 3 times each, recorded {ran}, complete={events[-1]['complete']}"


FROM_LIBRARY = """#include <iostream>
#include <memory>
#include <vector>
struct Sieve {
    int sum;
    Sieve(int k) : sum(0) {
        for (int i = 0; i < k; i++) {
            sum += i;
        }
    }
};
int main() {
    std::vector<Sieve> all;
    all.emplace_back(3);
    auto one = std::make_unique<Sieve>(2);
    std::cout << all[0].sum << one->sum << std::endl;
}
"""


@needs_cxx
def test_a_constructor_run_by_library_code_is_recorded(tmp_path):
    (tmp_path / "t.cpp").write_text(FROM_LIBRARY, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"31"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    turns = sum(e["k"] == "line" and e["loc"]["l"] == 8 for e in events)
    assert turns == 5, f"the loop body ran 5 times, recorded {turns}, complete={events[-1]['complete']}"


TEMPLATED = """#include <iostream>
#include <vector>
template <typename T>
struct Sum {
    T total;
    Sum(int k) : total(0) {
        for (int i = 0; i < k; i++) {
            total += i;
        }
    }
};
int main() {
    std::vector<Sum<int>> all;
    all.emplace_back(3);
    Sum<long> one{2};
    std::cout << all[0].total << one.total << std::endl;
}
"""


@needs_cxx
def test_a_class_template_constructor_is_recorded_too(tmp_path):
    (tmp_path / "t.cpp").write_text(TEMPLATED, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"31"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    turns = sum(e["k"] == "line" and e["loc"]["l"] == 8 for e in events)
    assert turns == 5, f"the loop body ran 5 times, recorded {turns}, complete={events[-1]['complete']}"


GLOBAL = """#include <iostream>
struct Table {
    int sum;
    Table() : sum(0) {
        for (int i = 0; i < 3; i++) {
            sum += i;
        }
    }
};
Table table;
int main() {
    int x = table.sum + 1;
    std::cout << x << std::endl;
}
"""


@needs_cxx
def test_a_global_object_is_built_by_functions_of_the_program_only(tmp_path):
    (tmp_path / "t.cpp").write_text(GLOBAL, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"4"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    entered = [e["fn"]["name"] for e in events if e["k"] == "frame.enter"]
    assert entered == ["Table", "main"], f"{entered}: the compiler's own start-up functions are not the program's"
    calls: list[list[int]] = []
    inside: list[int] | None = None
    for event in events:
        if event["k"] == "frame.enter":
            inside = []
            calls.append(inside)
        elif event["k"] == "frame.exit":
            inside = None
        elif event["k"] == "line":
            assert inside is not None, f"line {event['loc']['l']} is in neither function of the program"
            inside.append(event["loc"]["l"])
    table, main = calls
    assert table == [4, 5, 6, 5, 6, 5, 6, 5, 8], table
    # GCC on Linux also stops on main's closing brace; MinGW does not.
    assert main in ([12, 13], [12, 13, 14]), main


def _with_loop(head: str) -> str:
    return head + """ : sum(0) {
        for (int i = 0; i < k; i++) {
            sum += i;  // turn
        }
    }"""


SHAPES = f"""#include <iostream>
#include <vector>
struct Outer {{
    struct Nested {{
        int sum;
        {_with_loop("Nested(int k)")}
    }};
}};
namespace named {{
struct Box {{
    int sum;
    {_with_loop("Box(int k)")}
}};
}}
namespace {{
struct Hidden {{
    int sum;
    {_with_loop("Hidden(int k)")}
}};
}}
struct Apart {{
    int sum;
    Apart(int k);
}};
{_with_loop("Apart::Apart(int k)")}
int main() {{
    struct Local {{
        int sum;
        {_with_loop("Local(int k)")}
    }};
    Outer::Nested a{{2}};
    named::Box b{{2}};
    Hidden c{{2}};
    Apart d{{2}};
    Local e{{2}};
    std::cout << a.sum + b.sum + c.sum + d.sum + e.sum << std::endl;
}}
"""


@needs_cxx
def test_a_constructor_declared_anywhere_is_recorded(tmp_path):
    (tmp_path / "t.cpp").write_text(SHAPES, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "t.cpp", "--no-open", "--save", "t.avtrace"],
                         cwd=tmp_path, capture_output=True, stdin=subprocess.DEVNULL, timeout=240,
                         env=dict(os.environ, ALGOVERSE_OPEN="0"))
    assert run.returncode == 0 and run.stdout.split() == [b"5"], run.stderr
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    ran = [sum(e["k"] == "line" and e["loc"]["l"] == number for e in events)
           for number, text in enumerate(SHAPES.split("\n"), 1) if "// turn" in text]
    assert ran == [2, 2, 2, 2, 2] or not events[-1]["complete"], f"each loop body ran twice, recorded {ran}"
    assert ran == [2, 2, 2, 2, 2], f"nested, named, anonymous, out of line, local: recorded {ran}"
