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
    assert _eval_int(lambda expr: asked.append(expr) or "5", "n++") is None
    assert asked == []
    assert _eval_int(lambda expr: asked.append(expr) or "5", "n") == 5
    assert asked == ["n"]
