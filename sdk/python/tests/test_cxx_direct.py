"""Reading vectors by address must record exactly what reading them by member path records."""
from __future__ import annotations

import json
import os
import subprocess

import pytest

from algoverse.adapters import cxx_direct, gdbmi
from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx

needs_cxx = pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs g++ and gdb")

PROGRAM = r"""#include <cstdio>
#include <memory>
#include <string>
#include <utility>
#include <vector>
using namespace std;
using vi = vector<int>;

template <class T> struct Tagged : std::allocator<T> {
    long tag = 7;
    template <class U> struct rebind { using other = Tagged<U>; };
};

struct Edge { int to; int weight; };

int main() {
    vector<vector<int>> grid(3, vector<int>(4, 0));
    vector<vector<pair<int, int>>> adj(3);
    vector<string> names{"ab", "cd"};
    vector<char> letters{'x', 'y', 'z'};
    vector<unsigned char> bytes{200, 0, 7};
    vector<Edge> edges;
    vi alias{5, 6};
    vector<int, Tagged<int>> tagged{1, 2, 3};
    for (int i = 0; i < 3; i++) {
        grid[i][i] = i + 1;
        adj[i].push_back({i, i * 2});
        edges.push_back({i, i + 1});
        alias.push_back(i);
        tagged.push_back(i);
    }
    grid[0].clear();
    grid[1].resize(9, 4);
    grid.pop_back();
    letters[1] = 'q';
    printf("%zu %zu %zu\n", grid.size(), edges.size(), tagged.size());
}
"""


SHADOWED = r"""#include <cstdio>
#include <vector>
std::vector<int> v{1, 2};
int main() {
    int first = v[0];
    int second = v[1];
    std::vector<long long> v{5000000000LL, 6000000000LL};
    v[1] += first + second;
    printf("%lld\\n", v[1]);
}
"""


def test_the_words_of_a_header_are_read_or_refused():
    assert cxx_direct._words("{94824992235536, 94824992235560, 94824992235560}", 3) == [
        94824992235536, 94824992235560, 94824992235560]
    assert cxx_direct._words("{0 <repeats 5 times>, 7}", 6) == [0, 0, 0, 0, 0, 7]
    assert cxx_direct._words("{1, 2...}", 3) is None
    assert cxx_direct._words("{1, 2}", 3) is None
    assert cxx_direct._words(None, 3) is None


def _record(tmp_path, monkeypatch, name: str, direct: bool, program: str = PROGRAM) -> tuple[list[dict], int]:
    """The events of one recording and how many commands naming a vector member were sent."""
    source = tmp_path / "t.cpp"
    out, empty = tmp_path / f"{name}.avtrace", tmp_path / "in.txt"
    source.write_text(program, encoding="utf-8")
    empty.write_text("")
    cxx, gdb = find_cxx(), find_gdb()
    assert cxx is not None and gdb is not None
    exe = tmp_path / ("t.exe" if os.name == "nt" else "t")
    env = dict(os.environ, PATH=os.path.dirname(cxx) + os.pathsep + os.environ.get("PATH", ""))
    if not exe.exists():
        subprocess.run([cxx, "-g", "-O0", "-std=c++17", "-o", str(exe), str(source),
                        *(["-static"] if os.name == "nt" else [])], check=True, capture_output=True, env=env)
    sent: list[str] = []
    with monkeypatch.context() as patch:
        if not direct:
            patch.setattr(cxx_direct.VectorReads, "read", lambda self, expr: None)
        for method, commands in (("cmd", lambda a: [a[0]]), ("resume", lambda a: a[1]),
                                 ("prefetch", lambda a: [c for c in a[0] if c not in a[-1].ready])):
            real = getattr(gdbmi.GdbSession, method)

            def spy(session, *args, _real=real, _commands=commands, **kwargs):
                sent.extend(_commands((*args, session)))
                return _real(session, *args, **kwargs)

            patch.setattr(gdbmi.GdbSession, method, spy)
        assert gdbmi.trace_native(gdb=gdb, binary=exe, source=source, argv=[], out=out, lang="cpp",
                                  adapter="algoverse-cpp", runtime="test", catch_exceptions=True, std="c++17",
                                  stdin_path=empty) == 0
    events = []
    for line in out.read_text(encoding="utf-8").splitlines()[1:]:  # the header names the run
        event = json.loads(line)
        event.pop("t", None)
        events.append(event)
    return events, sum("_M_" in command for command in sent)


@needs_cxx
def test_reading_by_address_records_the_same_and_asks_for_far_fewer_members(tmp_path, monkeypatch):
    by_member, member_queries = _record(tmp_path, monkeypatch, "members", direct=False)
    by_address, left_over = _record(tmp_path, monkeypatch, "direct", direct=True)
    assert by_address == by_member
    assert left_over * 3 < member_queries, (left_over, member_queries)


@needs_cxx
def test_a_local_that_shadows_a_global_of_another_type_is_read_as_its_own_type(tmp_path, monkeypatch):
    by_member, _ = _record(tmp_path, monkeypatch, "members", direct=False, program=SHADOWED)
    by_address, _ = _record(tmp_path, monkeypatch, "direct", direct=True, program=SHADOWED)
    assert by_address == by_member
    assert "6000000003" in json.dumps(by_address)


SAME_NAME_STRUCTS = r"""#include <vector>
int main() {
    {
        struct P { int a; };
        std::vector<P> v{{1}, {2}};
        v[1].a = 3;
    }
    {
        struct P { long long a, b; };
        std::vector<P> w{{1, 2}, {3, 4}};
        w[1].a = 5;
    }
}
"""


@needs_cxx
def test_local_structs_that_share_a_name_are_read_as_before(tmp_path, monkeypatch):
    by_member, _ = _record(tmp_path, monkeypatch, "members", direct=False, program=SAME_NAME_STRUCTS)
    by_address, _ = _record(tmp_path, monkeypatch, "direct", direct=True, program=SAME_NAME_STRUCTS)
    assert by_address == by_member
