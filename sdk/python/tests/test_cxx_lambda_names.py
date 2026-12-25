"""A lambda keeps one name from the stop on its header line to its closing brace.

GDB calls every lambda frame ``operator()``, so the name comes from the line. It stops on
the header line when stepping in; naming that stop differently read as a second call.
"""
from __future__ import annotations

from algoverse.adapters.cxx_callables import find_callables, lambda_name

SOURCE = """\
int main() {
    auto longest = [&](int u,
                       int v) {
        return u + v;
    };
    auto outer = [&](int u) {
        auto inner = [&](int v) {
            return v + 1;
        };
        return inner(u);
    };
}
"""


def test_the_header_of_a_lambda_is_named_as_its_body_is():
    callables = find_callables(SOURCE)
    assert [lambda_name(callables, line) for line in (2, 3, 4, 5)] == ["longest"] * 4
    assert lambda_name(callables, 6) == "outer"


def test_the_line_that_defines_a_lambda_inside_another_stays_with_the_outer_one():
    """A stop there is far more often the outer lambda running that statement."""
    callables = find_callables(SOURCE)
    assert lambda_name(callables, 7) == "outer"
    assert lambda_name(callables, 8) == "inner"
    assert lambda_name(callables, 10) == "outer"
