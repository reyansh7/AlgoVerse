"""A deep stack is read from its top and the part that cannot have changed."""
from __future__ import annotations

from algoverse.adapters.gdb_mi import _parse_cstring
from algoverse.adapters.gdbmi import splice_frames


def _stack(*lines):  # innermost first, as the debugger lists it
    return [{"level": str(i), "func": "f", "addr": f"0x{n}", "line": str(n)} for i, n in enumerate(lines)]


def test_the_top_is_joined_to_the_unchanged_bottom():
    cached = _stack(3, 4, 4, 4, 4, 9)
    top = _stack(5, 4, 4)  # one call deeper than before
    joined = splice_frames(top, cached, depth=7)
    assert joined == _stack(5, 4, 4, 4, 4, 4, 9)


def test_a_shallower_stack_is_joined_too():
    joined = splice_frames(_stack(4, 4, 4), _stack(3, 4, 4, 4, 4, 9), depth=5)
    assert joined == _stack(4, 4, 4, 4, 9)


def test_a_mismatch_where_they_meet_is_refused():
    assert splice_frames(_stack(5, 4, 7), _stack(3, 4, 4, 4, 4, 9), depth=7) is None
    assert splice_frames(_stack(5, 4, 4), _stack(3, 9), depth=30) is None


def test_strings_parse_with_and_without_escapes():
    assert _parse_cstring('"abc",x', 0) == ("abc", 5)
    assert _parse_cstring(r'"a\"b\n",x', 0) == ('a"b\n', 8)
    assert _parse_cstring('"open', 0) == ("open", 5)
