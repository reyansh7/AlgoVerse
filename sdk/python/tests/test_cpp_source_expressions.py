"""Size expressions copied from the program's source are only evaluated when they cannot change anything."""

from __future__ import annotations

import pytest

from algoverse.adapters.gdbmi import _eval_int, reads_only


@pytest.mark.parametrize("text", ["n", "n * 4", "a.size", "p->count + 1", "v[2]", "sizeof(int)", "(n + 1) * sizeof(long)", "n == 3"])
def test_a_read_is_allowed(text):
    assert reads_only(text)


@pytest.mark.parametrize("text", ["n++", "--n", "n = 4", "next_id() * 4", "a.size()", "x, y", "n += 1"])
def test_a_side_effect_is_refused(text):
    assert not reads_only(text)


def test_a_refused_expression_never_reaches_the_debugger():
    asked: list[str] = []

    def ask(expr: str) -> str:
        asked.append(expr)
        return "5"

    assert _eval_int(ask, "n++") is None
    assert asked == []
    assert _eval_int(ask, "n") == 5
    assert asked == ["n"]


@pytest.mark.parametrize("text", ["i++", "--i", "n = 4", "$x = 1", "n += 1", "a[i++]", "*p = 0", "x<<=1"])
def test_the_debugger_is_never_asked_to_store_into_the_program(text):
    from algoverse.adapters.gdbmi import stores_into_program

    assert stores_into_program(text)


@pytest.mark.parametrize("text", [
    "n", "a->b", "x == 3", "x != 3", "x <= 3", "x >= 3", "$sp", "*(p)@4", "*(int *)0x10@3",
    "(std::map<int, int> *) q", "((std::_Rb_tree_node_base*)0x1)->_M_left", "(unsigned)$_siginfo._sifields._sigfault.si_addr",
])
def test_the_expressions_the_tracer_builds_for_itself_are_reads(text):
    from algoverse.adapters.gdbmi import stores_into_program

    assert not stores_into_program(text)


def test_the_tracer_trusts_only_a_debugger_that_says_calls_are_off():
    from algoverse.adapters.gdbmi import _calls_refused

    done = lambda value: [{"kind": "^", "cls": "done", "results": {"value": value}}]
    assert _calls_refused(done("off"))
    assert not _calls_refused(done("on"))
    assert not _calls_refused(done("auto"))
    assert not _calls_refused([{"kind": "^", "cls": "error", "results": {"msg": "unknown setting"}}])
    assert not _calls_refused([])


def test_the_debuggers_convenience_functions_are_not_reads():
    from algoverse.adapters.gdbmi import stores_into_program
    assert stores_into_program('$_shell("touch x")')
    assert stores_into_program("$_strlen(s)")
    assert not stores_into_program("a[i] + b[j]")
    assert not stores_into_program("n == $rsp")


def test_a_gzip_bomb_is_refused_not_expanded(tmp_path, monkeypatch):
    import gzip

    from algoverse import standalone
    from algoverse.standalone import TraceError, read_trace_text

    monkeypatch.setattr(standalone, "_MAX_DECOMPRESSED", 1000)
    bomb = tmp_path / "x.avtrace.gz"
    bomb.write_bytes(gzip.compress(b"0" * 5000))
    import pytest
    with pytest.raises(TraceError):
        read_trace_text(bomb)
    ok = tmp_path / "ok.avtrace.gz"
    ok.write_bytes(gzip.compress(b"{}\n"))
    assert read_trace_text(ok) == "{}\n"
