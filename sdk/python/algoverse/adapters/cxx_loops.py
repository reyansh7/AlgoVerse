"""Loops written on one line.

A line step stops once for such a loop, however often it turns. Its backward
jumps, found in the machine code, are where the debugger is asked to stop too.
"""
from __future__ import annotations

import re
from functools import lru_cache

# A number may hold ``'`` between its digits, which does not open a character.
_QUOTED_OR_COMMENT = re.compile(
    r"""(?P<number>(?<!\w)\d(?:[\w']*\w)?)|R"([^\s()\\]{0,16})\(.*?\)\2"|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|//.*|/\*.*?\*/""")
_HEAD = re.compile(r"\b(?:for|while)\b\s*\(")
# x86 jumps, and the AArch64 branches that are not calls.
_JUMP = re.compile(r"^(?:j\w+|b(?:\.\w+)?|cbn?z|tbn?z)\s.*?\b(0x[0-9a-f]+)\b")


@lru_cache(maxsize=4096)
def _code(line: str) -> str:
    """The line with strings and comments blanked, the same length as before."""
    return _QUOTED_OR_COMMENT.sub(lambda hit: hit[0] if hit["number"] else " " * len(hit[0]), line)


def loop_lines(src_lines: list[str]) -> list[int]:
    """Numbers of the lines that hold a whole ``for`` or ``while`` statement.

    A header whose body is on later lines is left to the line step: the compiler
    still gives some of its backward jumps to the header's line.
    """
    return [number for number, line in enumerate(src_lines, 1)
            if any(_statement_end(_code(line), head) for head in _HEAD.finditer(_code(line)))]


# ``int y =``, ``Node* next;``, ``std::vector<int> row{``: a declaration where a statement starts.
_DECLARATION = re.compile(
    r"(?:^|[{};)])\s*(?!(?:return|delete|goto|throw|new|else|case|co_return|co_yield|using|typedef)\b)"
    r"(?:(?:const|static|constexpr|volatile|unsigned|signed|long|short|struct)\s+)*"
    r"[A-Za-z_][\w:]*(?:\s*<[^;{}()]*>)?(?:\s*[*&]+\s*|\s+)([A-Za-z_]\w*)\s*(?=[=;\[{(,])")


def _more_declarators(code: str, index: int) -> set[str]:
    """``b`` in ``int a = 1, b = 2;``: the names after top-level commas of one declaration."""
    names: set[str] = set()
    depth = 0
    while index < len(code) and (depth or code[index] != ";"):
        depth += {"(": 1, "[": 1, "{": 1, ")": -1, "]": -1, "}": -1}.get(code[index], 0)
        if depth < 0:
            break
        if not depth and code[index] == ",":
            found = re.match(r",\s*[*&]*\s*([A-Za-z_]\w*)", code[index:])
            if found:
                names.add(found[1])
        index += 1
    return names


def inner_names(line: str) -> set[str]:
    """Names declared in the body of a loop written on this line. They are out of scope, or
    not yet written, where a turn is read. (A range-for's own variable is not listed.)"""
    code = _code(line)
    names: set[str] = set()
    for head in _HEAD.finditer(code):
        end = _statement_end(code, head)
        if end is None:
            continue
        depth, index = 0, head.end() - 1
        while index < end:  # past the header's parentheses
            depth += {"(": 1, ")": -1}.get(code[index], 0)
            index += 1
            if not depth:
                break
        names |= _declared_in(code[index:end])
    # A ``do`` body comes before its ``while``, so it is no part of the statement above.
    for opened in re.finditer(r"\bdo\b\s*\{", code):
        braces = 0
        for end in range(opened.end() - 1, len(code)):
            braces += {"{": 1, "}": -1}.get(code[end], 0)
            if not braces:
                names |= _declared_in(code[opened.end() - 1:end + 1])
                break
    return names


def _declared_in(body: str) -> set[str]:
    names: set[str] = set()
    for found in _DECLARATION.finditer(body):
        names.add(found[1])
        names.update(_more_declarators(body, found.end()))
    return names


# The first declarator of a ``for`` header: ``int j = 0``, ``auto& x :``.
_HEADER_DECLARATION = re.compile(
    r"\s*(?:(?:const|static|constexpr|volatile|unsigned|signed|long|short|struct)\s+)*"
    r"[A-Za-z_][\w:]*(?:\s*<[^;{}()]*>)?(?:\s*[*&]+\s*|\s+)([A-Za-z_]\w*)\s*(?=[=;\[{(,]|:(?!:))")


def later_loop_names(line: str) -> dict[str, int]:
    """Variables that the headers of the second and later loops on this line declare, each
    with its loop's number. Until the run has reached that loop such a name holds nothing."""
    code = _code(line)
    names: dict[str, int] = {}
    first: set[str] = set()
    for number, head in enumerate(_HEAD.finditer(code), 1):
        declared = _HEADER_DECLARATION.match(code, head.end()) if head[0].startswith("for") else None
        if not declared:
            continue
        for name in (declared[1], *_more_declarators(code, declared.end())):
            if number == 1:
                first.add(name)
            elif name not in first:
                names.setdefault(name, number)
    return names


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
