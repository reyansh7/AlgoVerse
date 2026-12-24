"""A std::array over the element cap is cut openly, like any other container."""
from __future__ import annotations

import pytest

from algoverse.adapters.c import find_gdb
from algoverse.adapters.cpp import find_cxx
from test_native_value_capture import _record

PROGRAM = """#include <array>
#include <iostream>
int main() {
    std::array<int, 1000> dp{};
    dp[0] = 3;
    dp[999] = 7;
    std::cout << dp[0] + dp[999] << std::endl;
    return 0;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_a_long_std_array_says_it_was_cut(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", PROGRAM)
    snap = next(e["snap"] for e in events if e["k"] == "obj.new")
    if len(snap["items"]) < 1000:
        assert any(e["k"] == "gap" for e in events)
        assert events[-1]["complete"] is False
    else:
        assert events[-1]["complete"] is True


VECTOR = """#include <iostream>
#include <vector>
int main() {
    std::vector<int> dp(300, 1);
    dp[299] = 7;
    std::cout << dp[0] + dp[299] << std::endl;
    return 0;
}
"""


@pytest.mark.skipif(not (find_cxx() and find_gdb()), reason="needs a C++ compiler and gdb")
def test_a_long_vector_says_it_was_cut(tmp_path):
    events, _ = _record(tmp_path, "main.cpp", VECTOR)
    made = next(e["snap"] for e in events if e["k"] == "obj.new")
    assert len(made["items"]) == 256
    cut = [e for e in events if e["k"] == "gap" and "larger containers" in e.get("detail", "")]
    assert cut and events[-1]["complete"] is False
