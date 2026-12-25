"""What a line of C++ says is read from its code, not from its strings or from a call that looks like a header."""
from __future__ import annotations

import pytest

from algoverse.adapters.cxx_source import body_start, function_start, line_idents, names_written
from algoverse.adapters.cxx_scopes import Scopes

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
    "int dfs(int r) {", "static std::vector<int> dfs(const Node *r) {", "    void Solution::dfs(int r) {",
    "class Solution { public: int dfs(int r) {", "auto dfs(int r) -> int {",
])
def test_a_header_is_still_found(header):
    assert function_start(["#include <vector>", header, "    return 0;", "}"], "dfs", 3) == 2


def test_two_slashes_inside_a_string_do_not_hide_the_rest_of_the_line():
    line = 'std::string u = "http://x"; count++; // total++;'
    assert {"u", "count"} <= names_written(line) and "total" not in names_written(line)
    assert {"u", "count"} <= line_idents(line) and "total" not in line_idents(line)


@pytest.mark.parametrize("header", [
    "template <class T = int> T dfs(T r) {",
    "__attribute__((noinline)) int dfs(int r) {",
    "int one(int x) { return x; } int dfs(int r) {",
    "struct S { int n = 0; int dfs(int r) {",
    "int dfs(int r) const noexcept {",
    "    dfs(int v) : val(v), next(nullptr) {",
    "int dfs(int r) { return r; }",
    "fn dfs(r: i32) -> (i32, i32) {",
])
def test_anything_may_stand_before_a_header(header):
    assert function_start(["#include <vector>", header, "    return 0;", "}"], "dfs", 3) == 2


def test_a_header_over_several_lines_is_found_at_the_line_that_names_it():
    assert function_start(["int dfs(int r,", "        int c)", "{", "    return r + c;", "}"], "dfs", 4) == 1


@pytest.mark.parametrize("call", [
    "    std::cout << dfs(r + 1) << std::endl;",
    "    dfs(r - 1) ||",
    "    return r ? dfs(r - 1) : 0;",
    "    if (dfs(r)->val) {",
    "    if (a && dfs(r - 1) && b) {",
    "    for (int x : dfs(r - 1)) {",
])
def test_a_call_inside_the_body_is_not_a_header(call):
    assert function_start(["int dfs(int r) {", call, "        r++;", "    return r;", "}"], "dfs", 4) == 1 \
        and function_start(["int main() {}", "int dfs(int r) {", call, "    return r;", "}"], "dfs", 4) == 2


def test_an_overloaded_call_operator_has_its_own_parentheses():
    assert function_start(["struct By {", "    bool operator()(int a, int b) const {", "        return a < b;", "    }"],
                          "By::operator()", 3) == 2


def test_a_digit_separator_is_not_the_start_of_a_character():
    assert {"a", "c"} <= names_written("int a = 1'000, c = 'x';")


def test_a_brace_or_slashes_in_a_string_do_not_move_the_end_of_a_body():
    lines = ["int f() {", '    puts("}"); puts("//");', '    auto s = R"(a "b" { )";', "    return 0;", "}"]
    assert body_start(lines, 4) == 1


def test_a_digit_separator_does_not_hide_a_declaration_from_the_scopes():
    source = "void f() {\n    int a = 1'000, c = 'x';\n    a += c;\n}\n"
    assert {d.name for d in Scopes(source).declared_on(2)} == {"a", "c"}
