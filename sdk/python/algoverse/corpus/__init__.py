"""
Validation corpus — real programs, run through one unchanged pipeline.

These are not demos and not a supported-algorithm list. They exist to answer
one question with evidence: *does the same instrumentation produce a usable
trace for code it was never tuned for?*

The rule that makes this corpus meaningful: nothing downstream of
:func:`programs` may branch on a program's name. A test that special-cases
``"bfs"`` proves nothing, so the corpus is exposed as opaque
:class:`Program` records and every consumer must treat them uniformly.

Adding a program here is cheap and encouraged. Adding a code path that names
one is a regression.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable


@dataclass(frozen=True)
class Program:
    """One corpus entry: a callable plus the arguments to run it with.

    ``name`` is for test output only. Nothing may dispatch on it.
    """

    name: str
    fn: Callable[..., Any]
    args: tuple[Any, ...] = ()
    #: What the program should return, used to prove instrumentation did not
    #: change behaviour.
    expect: Any = None
    #: Bootstrap for ``metadata.initial``. Empty for programs that touch no
    #: visualizable structure — v0.3 permits that rather than inventing one.
    initial: dict[str, Any] = field(default_factory=dict)


# --- 1. array traversal ---------------------------------------------------


def array_traversal(arr: list[int]) -> list[int]:
    seen = []
    for i in range(len(arr)):
        seen.append(arr[i])
    return seen


# --- 2. linear search -----------------------------------------------------


def linear_search(arr: list[int], target: int) -> int:
    for i in range(len(arr)):
        if arr[i] == target:
            return i
    return -1


# --- 3. binary search -----------------------------------------------------


def binary_search(arr: list[int], target: int) -> int:
    lo, hi = 0, len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        if arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1


# --- 4. insertion sort ----------------------------------------------------


def insertion_sort(arr: list[int]) -> list[int]:
    a = list(arr)
    for i in range(1, len(a)):
        key = a[i]
        j = i - 1
        while j >= 0 and a[j] > key:
            a[j + 1] = a[j]
            j -= 1
        a[j + 1] = key
    return a


# --- 5. merge sort --------------------------------------------------------


def merge_sort(arr: list[int]) -> list[int]:
    if len(arr) <= 1:
        return list(arr)
    mid = len(arr) // 2
    left = merge_sort(arr[:mid])
    right = merge_sort(arr[mid:])
    merged = []
    i = j = 0
    while i < len(left) and j < len(right):
        if left[i] <= right[j]:
            merged.append(left[i])
            i += 1
        else:
            merged.append(right[j])
            j += 1
    while i < len(left):
        merged.append(left[i])
        i += 1
    while j < len(right):
        merged.append(right[j])
        j += 1
    return merged


# --- 6. quicksort ---------------------------------------------------------


def quicksort(arr: list[int]) -> list[int]:
    if len(arr) <= 1:
        return list(arr)
    pivot = arr[len(arr) // 2]
    less = []
    equal = []
    greater = []
    for value in arr:
        if value < pivot:
            less.append(value)
        elif value > pivot:
            greater.append(value)
        else:
            equal.append(value)
    return quicksort(less) + equal + quicksort(greater)


# --- 7. recursion ---------------------------------------------------------


def factorial(n: int) -> int:
    if n <= 1:
        return 1
    return n * factorial(n - 1)


# --- 8. matrix traversal --------------------------------------------------


def matrix_sum(grid: list[list[int]]) -> int:
    total = 0
    for row in range(len(grid)):
        for col in range(len(grid[row])):
            total += grid[row][col]
    return total


# --- 9. BFS ---------------------------------------------------------------


def bfs(graph: dict[str, list[str]], start: str) -> list[str]:
    order = []
    visited = {start}
    frontier = [start]
    while frontier:
        node = frontier.pop(0)
        order.append(node)
        for neighbour in graph.get(node, []):
            if neighbour not in visited:
                visited.add(neighbour)
                frontier.append(neighbour)
    return order


# --- 10. DFS --------------------------------------------------------------


def dfs(graph: dict[str, list[str]], start: str) -> list[str]:
    order = []
    visited = set()
    stack = [start]
    while stack:
        node = stack.pop()
        if node in visited:
            continue
        visited.add(node)
        order.append(node)
        for neighbour in reversed(graph.get(node, [])):
            if neighbour not in visited:
                stack.append(neighbour)
    return order


# --- 11. tree traversal ---------------------------------------------------


def inorder(tree: dict[str, Any]) -> list[int]:
    out: list[int] = []
    stack: list[Any] = []
    node: Any = tree
    while stack or node is not None:
        while node is not None:
            stack.append(node)
            node = node.get("left")
        node = stack.pop()
        out.append(node["value"])
        node = node.get("right")
    return out


# --- 12. 1D dynamic programming -------------------------------------------


def fib_dp(n: int) -> int:
    table = [0] * (n + 1)
    if n >= 1:
        table[1] = 1
    for i in range(2, n + 1):
        table[i] = table[i - 1] + table[i - 2]
    return table[n]


# --- 13. 2D dynamic programming -------------------------------------------


def grid_paths(rows: int, cols: int) -> int:
    table = [[0] * cols for _ in range(rows)]
    for r in range(rows):
        for c in range(cols):
            if r == 0 or c == 0:
                table[r][c] = 1
            else:
                table[r][c] = table[r - 1][c] + table[r][c - 1]
    return table[rows - 1][cols - 1]


# --- aliasing / identity (PROGRAM 4 from the directive) -------------------


def aliasing() -> list[int]:
    a = [1, 2]
    b = a
    b[0] = 99
    return a


# --- scalar-only control flow (PROGRAM 2 from the directive) --------------


def scalar_branch(x: int) -> int:
    if x > 5:
        x += 2
    else:
        x -= 2
    return x


_GRAPH = {
    "a": ["b", "c"],
    "b": ["d"],
    "c": ["d"],
    "d": [],
}

_TREE = {
    "value": 2,
    "left": {"value": 1, "left": None, "right": None},
    "right": {"value": 3, "left": None, "right": None},
}


def programs() -> list[Program]:
    """The corpus. Order is stable so generated traces are stable."""
    return [
        Program("array_traversal", array_traversal, ([5, 2, 8],), [5, 2, 8], {"array": [5, 2, 8]}),
        Program("linear_search", linear_search, ([4, 7, 9], 9), 2, {"array": [4, 7, 9]}),
        Program("binary_search", binary_search, ([1, 3, 5, 7, 9], 7), 3, {"array": [1, 3, 5, 7, 9]}),
        Program("insertion_sort", insertion_sort, ([3, 1, 2],), [1, 2, 3], {"array": [3, 1, 2]}),
        Program("merge_sort", merge_sort, ([4, 1, 3, 2],), [1, 2, 3, 4], {"array": [4, 1, 3, 2]}),
        Program("quicksort", quicksort, ([4, 1, 3, 2],), [1, 2, 3, 4], {"array": [4, 1, 3, 2]}),
        Program("factorial", factorial, (5,), 120, {}),
        Program("matrix_sum", matrix_sum, ([[1, 2], [3, 4]],), 10, {}),
        Program("bfs", bfs, (_GRAPH, "a"), ["a", "b", "c", "d"], {}),
        Program("dfs", dfs, (_GRAPH, "a"), ["a", "b", "d", "c"], {}),
        Program("inorder", inorder, (_TREE,), [1, 2, 3], {}),
        Program("fib_dp", fib_dp, (10,), 55, {"array": [0]}),
        Program("grid_paths", grid_paths, (3, 3), 6, {}),
        Program("aliasing", aliasing, (), [99, 2], {"array": [1, 2]}),
        Program("scalar_branch", scalar_branch, (10,), 12, {}),
    ]


__all__ = ["Program", "programs"]
