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
from test_trace_fidelity import _record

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


def _untraced(tmp_path, source):
    (tmp_path / "plain.cpp").write_text(source, encoding="utf-8")
    exe = tmp_path / "plain.exe"
    built = subprocess.run([find_cxx(), "-g", "-O0", "-o", str(exe), str(tmp_path / "plain.cpp")],
                           capture_output=True, text=True, timeout=120)
    assert built.returncode == 0, built.stderr
    ran = subprocess.run([str(exe)], capture_output=True, text=True, timeout=30, input="")
    return ran.stdout, ran.returncode


@needs_cxx
@pytest.mark.parametrize("name", sorted(PROGRAMS))
def test_tracing_does_not_change_the_programs_output(tmp_path, name):
    want, status = _untraced(tmp_path, PROGRAMS[name])
    assert status == 0
    events, shown = _record(tmp_path, "main.cpp", PROGRAMS[name])
    assert shown.decode("utf-8", "replace").replace("\r\n", "\n").startswith(want) or want in shown.decode(
        "utf-8", "replace").replace("\r\n", "\n"), (name, want, shown)
    end = next(e for e in reversed(events) if e["k"] == "session.end")
    assert end.get("exit_code", 0) == 0, (name, end)
