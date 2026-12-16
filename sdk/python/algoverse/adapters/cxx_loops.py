"""Loops written on one line.

A line step stops once for such a loop, however often it turns. Its backward
jumps, found in the machine code, are where the debugger is asked to stop too.
"""
from __future__ import annotations

import re

_QUOTED_OR_COMMENT = re.compile(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//.*|/\*.*?\*/')
_HEAD = re.compile(r"\b(?:for|while)\b\s*\(")
# x86 jumps, and the AArch64 branches that are not calls.
_JUMP = re.compile(r"^(?:j\w+|b(?:\.\w+)?|cbn?z|tbn?z)\s.*?\b(0x[0-9a-f]+)\b")


def _code(line: str) -> str:
    """The line with strings and comments blanked, the same length as before."""
    return _QUOTED_OR_COMMENT.sub(lambda hit: " " * len(hit[0]), line)


def loop_lines(src_lines: list[str]) -> list[int]:
    """Numbers of the lines that hold a whole ``for`` or ``while`` statement.

    A header whose body is on later lines is left to the line step: the compiler
    still gives some of its backward jumps to the header's line.
    """
    return [number for number, line in enumerate(src_lines, 1)
            if any(_statement_end(_code(line), head) for head in _HEAD.finditer(_code(line)))]


def _statement_end(code: str, head: re.Match[str]) -> int | None:
    """Where the loop whose header ``head`` begins ends on this line, if it does."""
    depth = 0
    index = head.end() - 1
    while index < len(code):  # the header's parentheses
        depth += {"(": 1, ")": -1}.get(code[index], 0)
        index += 1
        if not depth:
            break
    braces = 0
    while index < len(code):  # the body: one block, or up to its semicolon
        ch = code[index]
        depth += {"(": 1, ")": -1}.get(ch, 0)
        braces += {"{": 1, "}": -1}.get(ch, 0)
        index += 1
        if not depth and not braces and ch in ";}":
            return index
    return None


def line_ranges(table: list[tuple[int, int]]) -> dict[int, list[tuple[int, int]]]:
    """Address ranges of each line, from a line table of (address, line).

    Line 0 marks code the compiler made for the line before it.
    """
    ranges: dict[int, list[tuple[int, int]]] = {}
    rows = sorted(table, key=lambda row: row[0])
    current = 0
    for (start, line), (end, _) in zip(rows, rows[1:]):
        current = line or current
        if current and end > start:
            held = ranges.setdefault(current, [])
            if held and held[-1][1] == start:
                held[-1] = (held[-1][0], end)
            else:
                held.append((start, end))
    return ranges


def backward_jumps(instructions: list[tuple[int, str]],
                   ranges: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """(address, target) of each jump of one line that goes back to an earlier place on it."""
    found = []
    for address, text in instructions:
        hit = _JUMP.match(text.strip())
        if hit:
            target = int(hit[1], 16)
            if target < address and any(start <= target < end for start, end in ranges):
                found.append((address, target))
    return found


def through_loop(line: str) -> str:
    """The line up to the end of its first ``for`` or ``while`` statement.

    What follows the loop has not run while the loop is still turning. The whole
    line is returned for ``do``, whose statement ends with its condition.
    """
    code = _code(line)
    head = _HEAD.search(code)
    if not head or re.search(r"\bdo\b", code[:head.start()]):
        return line
    return line[:_statement_end(code, head)]
