"""Tracing must not change what the program does: same stdout and exit status as the untraced build.

The debugger runs any expression it is given inside the program. ``m[k]`` on a std::map
inserts, a user-defined ``operator[]`` or a function call runs user code, and a pointer
read through a getter allocates. Observation must never do those things.
"""

from __future__ import annotations

import subprocess

import pytest

from algoverse.adapters.cpp import find_cxx
from algoverse.adapters.c import find_gdb
import json
import sys

from test_trace_fidelity import ENV

needs_cxx = pytest.mark.skipif(not find_cxx() or not find_gdb(), reason="needs g++ and gdb")

PROGRAMS = {
    "map_index_allocation": """#include <map>
#include <iostream>
#include <string>
using namespace std;
int main() {
    map<char, int*> m;
    string w = "abc";
    for (char ch : w) {
        if (!m.count(ch)) m[ch] = new int(ch);
    }
    cout << m.size();
    for (auto& kv : m) cout << " " << (kv.second ? string(1, kv.first) : string("NULL"));
    cout << "\\n";
}
""",
    "unordered_map_index_allocation": """#include <unordered_map>
#include <iostream>
using namespace std;
int main() {
    unordered_map<int, int*> m;
    for (int i = 0; i < 4; i++) {
        if (!m.count(i)) m[i] = new int(i * 10);
    }
    int total = 0;
    for (int i = 0; i < 4; i++) total += m.count(i) && m[i] ? *m[i] : -1;
    cout << m.size() << " " << total << "\\n";
}
""",
    "user_operator_index_counts_calls": """#include <iostream>
using namespace std;
static int calls = 0;
struct Table {
    int* slot[4] = {nullptr, nullptr, nullptr, nullptr};
    int*& operator[](int i) { calls++; return slot[i]; }
};
int main() {
    Table t;
    for (int i = 0; i < 4; i++) t[i] = new int(i);
    int sum = 0;
    for (int i = 0; i < 4; i++) sum += *t.slot[i];
    cout << calls << " " << sum << "\\n";
}
""",
    "call_in_allocation_target": """#include <iostream>
using namespace std;
static int cursor = 0;
int* cells[8];
int next() { return cursor++; }
int main() {
    for (int i = 0; i < 4; i++) cells[next()] = new int(i + 1);
    cout << cursor << " " << (cells[0] != nullptr) << (cells[3] != nullptr) << (cells[4] == nullptr) << "\\n";
}
""",
    "nested_assignment": """#include <iostream>
using namespace std;
int main() {
    int *a, *b;
    a = b = new int(7);
    *a += 1;
    cout << *b << " " << (a == b) << "\\n";
}
""",
    "constructor_with_side_effect": """#include <iostream>
using namespace std;
static int made = 0;
struct Node { int id; Node() : id(++made) {} };
int main() {
    Node* nodes[3];
    for (int i = 0; i < 3; i++) nodes[i] = new Node();
    cout << made << " " << nodes[2]->id << "\\n";
}
""",
    "size_expression_with_side_effect": """#include <iostream>
using namespace std;
int main() {
    int n = 2;
    int* p = new int[n++];
    p[0] = 5; p[1] = 6;
    cout << n << " " << p[0] + p[1] << "\\n";
}
""",
    "trie_with_map_children": """#include <map>
#include <iostream>
#include <string>
#include <vector>
using namespace std;
struct TrieNode { map<char, TrieNode*> children; bool word = false; };
int main() {
    TrieNode* root = new TrieNode();
    vector<string> words = {"oath", "pea", "eat", "rain"};
    for (const string& w : words) {
        TrieNode* node = root;
        for (char ch : w) {
            if (!node->children.count(ch)) node->children[ch] = new TrieNode();
            node = node->children[ch];
        }
        node->word = true;
    }
    int found = 0;
    for (const string& w : words) {
        TrieNode* node = root;
        for (char ch : w) node = node->children.count(ch) ? node->children[ch] : nullptr;
        found += node && node->word;
    }
    cout << found << " " << root->children.size() << "\\n";
}
""",
    "stderr_and_exit_status": """#include <cstdio>
#include <map>
using namespace std;
int main() {
    map<int, int*> m;
    for (int i = 0; i < 3; i++) if (!m.count(i)) m[i] = new int(i);
    fprintf(stderr, "warn %d\\n", (int)m.size());
    printf("out %d\\n", *m[2]);
    return 3;
}
""",
    "member_getter_target": """#include <iostream>
#include <vector>
using namespace std;
struct Pool {
    vector<int*> items;
    int*& at(int i) { if ((int)items.size() <= i) items.resize(i + 1, nullptr); return items[i]; }
};
int main() {
    Pool p;
    for (int i = 0; i < 3; i++) p.at(i) = new int(i + 1);
    int s = 0;
    for (int* q : p.items) s += *q;
    cout << p.items.size() << " " << s << "\\n";
}
""",
}


def _plain(text: str) -> str:
    return text.replace("\r\n", "\n")


def _untraced(tmp_path, source):
    (tmp_path / "plain.cpp").write_text(source, encoding="utf-8")
    exe = tmp_path / "plain.exe"
    cxx = find_cxx()
    assert cxx
    built = subprocess.run([str(cxx), "-g", "-O0", "-o", str(exe), str(tmp_path / "plain.cpp")],
                           capture_output=True, text=True, timeout=120)
    assert built.returncode == 0, built.stderr
    ran = subprocess.run([str(exe)], capture_output=True, text=True, timeout=30, input="")
    return _plain(ran.stdout), _plain(ran.stderr), ran.returncode


def _traced(tmp_path, source):
    (tmp_path / "main.cpp").write_text(source, encoding="utf-8")
    run = subprocess.run([sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "t.avtrace", "main.cpp"],
                         cwd=tmp_path, input=b"", capture_output=True, timeout=280, env=ENV)
    events = [json.loads(line) for line in (tmp_path / "t.avtrace").read_text(encoding="utf-8").splitlines()]
    # The tracer's own notes ("algoverse: Compiling C++...") are not the program's stderr.
    err = "".join(line for line in _plain(run.stderr.decode("utf-8", "replace")).splitlines(keepends=True)
                  if not line.startswith("algoverse:"))
    return _plain(run.stdout.decode("utf-8", "replace")), err, run.returncode, events


@needs_cxx
@pytest.mark.parametrize("name", sorted(PROGRAMS))
def test_tracing_does_not_change_what_the_program_does(tmp_path, name):
    out, err, status = _untraced(tmp_path, PROGRAMS[name])
    shown, shown_err, shown_status, events = _traced(tmp_path, PROGRAMS[name])
    assert shown == out, name
    assert shown_err == err, name
    assert shown_status == status, name
    end = next(e for e in reversed(events) if e["k"] == "session.end")
    assert "exit_code" in end, end
    assert end["exit_code"] == status, (name, end)


def _allocation_gaps(events):
    return [e for e in events if e["k"] == "gap" and e.get("scope") == "objects" and "allocation" in str(e.get("detail"))]


@needs_cxx
@pytest.mark.parametrize("name", ["user_operator_index_counts_calls", "call_in_allocation_target", "size_expression_with_side_effect"])
def test_an_allocation_that_cannot_be_followed_is_a_gap_and_the_recording_is_not_complete(tmp_path, name):
    """Where the block landed is only known by running the program's code: say so, do not guess."""
    *_, events = _traced(tmp_path, PROGRAMS[name])
    assert _allocation_gaps(events), "an allocation whose address could not be read was dropped without a gap"
    end = next(e for e in reversed(events) if e["k"] == "session.end")
    assert end.get("complete") is not True, end


@needs_cxx
@pytest.mark.parametrize("name", ["map_index_allocation", "unordered_map_index_allocation", "trie_with_map_children"])
def test_a_block_stored_in_a_standard_map_is_found_from_the_maps_own_storage(tmp_path, name):
    """``m[key] = new T`` needs no gap: the entry is read from the container's storage, not by operator[]."""
    *_, events = _traced(tmp_path, PROGRAMS[name])
    assert not _allocation_gaps(events), _allocation_gaps(events)


VECTOR_ALLOCATION = """#include <vector>
#include <iostream>
struct Node { int v; Node(int x) : v(x) {} };
int main() {
    std::vector<Node*> nodes(3, nullptr);
    for (int i = 0; i < 3; i++) nodes[i] = new Node(i * 10);
    long t = 0;
    for (int i = 0; i < 3; i++) t += nodes[i]->v;
    for (int i = 0; i < 3; i++) delete nodes[i];
    std::cout << t << "\\n";
}
"""


@needs_cxx
def test_a_block_stored_in_a_vector_is_found_from_the_vectors_storage_without_a_gap(tmp_path):
    out, err, status = _untraced(tmp_path, VECTOR_ALLOCATION)
    shown, shown_err, shown_status, events = _traced(tmp_path, VECTOR_ALLOCATION)
    assert (shown, shown_err, shown_status) == (out, err, status)
    assert not _allocation_gaps(events), _allocation_gaps(events)


def _allocation_program(body: str) -> str:
    return (
        "#include <cstdio>\n#include <cstdlib>\n#include <vector>\n"
        "struct Node { int val; };\n"
        "int main() {\n" + body + '\n    puts("done");\n}\n'
    )


# The address of a block allocated straight into a call is stored into no variable the tracer
# can follow. That matters once memory is released: a later block can reuse the address.
UNFOLLOWED = {
    "released": "    std::vector<Node*> nodes;\n    nodes.push_back(new Node{1});\n    delete nodes[0];",
    "never_released": "    std::vector<Node*> nodes;\n    nodes.push_back(new Node{1});",
    "empty_blocks": "    int* a = new int[0];\n    void* b = malloc(0);\n    delete[] a;\n    free(b);",
}


@needs_cxx
@pytest.mark.parametrize("name,gaps", [("released", True), ("never_released", False), ("empty_blocks", False)])
def test_an_allocation_stored_nowhere_is_a_gap_only_once_memory_is_released(tmp_path, name, gaps):
    out, _, status, events = _traced(tmp_path, _allocation_program(UNFOLLOWED[name]))
    assert (out.strip(), status) == ("done", 0)
    assert bool(_allocation_gaps(events)) is gaps, _allocation_gaps(events)
    end = next(e for e in reversed(events) if e["k"] == "session.end")
    if name != "empty_blocks":  # its bare int* and void* locals are a gap of their own
        assert bool(end.get("complete")) is not gaps, end


THREADED = """#include <cstdio>
#include <thread>
void work(int* data) {
    for (int i = 0; i < 4; i++) data[i] = i + 10;
}
int main() {
    int data[4] = {0, 0, 0, 0};
    int before = data[0];
    std::thread t(work, data);
    t.join();
    int total = 0;
    for (int i = 0; i < 4; i++) total += data[i];
    printf("%d %d\\n", before, total);
    return 2;
}
"""


@needs_cxx
def test_a_second_thread_does_not_change_the_output_and_is_a_declared_gap(tmp_path):
    out, _, status, events = _traced(tmp_path, THREADED)
    assert (out.strip(), status) == ("0 46", 2)
    assert any(e["k"] == "gap" and e["scope"] == "lanes" for e in events), [e for e in events if e["k"] == "gap"]
    # The worker's function is not shown as a call made by main.
    assert [e["fn"]["name"] for e in events if e["k"] == "frame.enter"] == ["main"]
    end = next(e for e in reversed(events) if e["k"] == "session.end")
    assert end["exit_code"] == 2 and not end.get("complete")
