"""What a line of C++ says is read from its code, not from its strings or from a call that looks like a header."""
from __future__ import annotations

import pytest

from algoverse.adapters.cxx_source import function_start, line_idents, names_written

RECURSIVE = """bool dfs(int r) {
    if (dfs(r + 1)) {
        return true;
    }
    while (!dfs(r + 2)) {
        r++;
    }
    bool seen = r > 0 && dfs(r - 1)
        || dfs(0);
    return seen;
}""".split("\n")


@pytest.mark.parametrize("line", [3, 6, 10])
def test_a_recursive_call_is_not_where_the_function_starts(line):
    assert function_start(RECURSIVE, "dfs", line) == 1


@pytest.mark.parametrize("header", [
    "int dfs(int r) {", "static std::vector<int> dfs(const Node *r)", "    void Solution::dfs(int r) {",
    "class Solution { public: int dfs(int r) {", "auto dfs(int r) -> int {",
])
def test_a_header_is_still_found(header):
    assert function_start(["#include <vector>", header, "    return 0;", "}"], "dfs", 3) == 2


def test_two_slashes_inside_a_string_do_not_hide_the_rest_of_the_line():
    line = 'std::string u = "http://x"; count++; // total++;'
    assert {"u", "count"} <= names_written(line) and "total" not in names_written(line)
    assert {"u", "count"} <= line_idents(line) and "total" not in line_idents(line)
