"""Where each local of a C or C++ source file is in scope.

GDB lists every variable of a block from the block's first instruction, so a
variable not yet declared (or left behind by an earlier turn of a loop) is
listed with whatever its stack slot holds. Only the source says when it exists.

This reads braces, statements and control headers, not C++: what it cannot
make out it says nothing about.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, replace
from typing import Literal

_BLANKED = re.compile(
    r"(?P<number>(?<!\w)\d(?:[\w']*\w)?)|//[^\n]*|/\*.*?\*/|R\"\((?:.*?)\)\"|\"(?:\\.|[^\"\\\n])*\"|'(?:\\.|[^'\\\n])+'|^[ \t]*#(?:[^\n]*\\\n)*[^\n]*",
    re.S | re.M)
_LABEL = re.compile(r"^\s*(?:(?:case\b(?:[^:]|::)*|default\s*|public\s*|private\s*|protected\s*):(?!:)\s*|else\b\s*|do\b\s*)")
_QUALIFIER = re.compile(r"\s*(?:const|static|constexpr|volatile|unsigned|signed|long|short|struct|register|mutable|thread_local|typename)\b")
_NAME = re.compile(r"\s*([A-Za-z_]\w*)")
_NOT_A_TYPE = {"return", "delete", "goto", "throw", "new", "case", "using", "typedef", "co_return", "co_yield",
               "co_await", "sizeof", "operator", "template", "break", "continue", "if", "for", "while", "switch"}
_LAMBDA = re.compile(r"\]\s*(?:<[^;{}]*>\s*)?(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*)?"
                     r"(?:(?:mutable|noexcept|constexpr)\b\s*)*(?:->\s*[\w:<>,\*&\s]+?)?\s*$")
_TYPE_BLOCK = re.compile(r"^\s*(?:template\s*<.*>\s*)?(?:typedef\s+)?(?:class|struct|union|enum|namespace|extern)\b[^()=]*$", re.S)
_CODE_HEADER = re.compile(r"(?:\)|\belse|\bdo|\btry)\s*(?:(?:const|noexcept|override|final|mutable)\b\s*)*(?:->\s*[^{}();=]+)?$")
_CONTROL = re.compile(r"^\s*(for|if|while|switch|catch)(?:\s+constexpr)?\s*$")
_FOR_MACRO = re.compile(r"^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)\(([^)]*)\)((?:[^\n]*\\\n)*[^\n]*)", re.M)


@dataclass
class Declaration:
    name: str
    after: int  # in scope on lines below this one: the line its statement ends on, or the header's
    end: int  # the last line of its scope
    header: bool  # declared by a ``for``, ``if``, ``while`` or ``switch`` header
    initialised: bool
    barrier: int  # the lambda or class body it is in, 0 for none


def _blank(text: str) -> str:
    return _BLANKED.sub(lambda hit: hit[0] if hit["number"] else re.sub(r"[^\n]", " ", hit[0]), text)


def _skip_angles(text: str, at: int) -> int:
    """Past the ``<...>`` starting at ``at``, or ``at`` when it does not close."""
    depth = 0
    for index in range(at, len(text)):
        depth += {"<": 1, ">": -1}.get(text[index], 0)
        if not depth:
            return index + 1
        if text[index] in ";{}":
            break
    return at


def declarators(statement: str) -> list[tuple[str, bool]]:
    """(name, initialised) for each local a statement declares; empty for any other statement."""
    text = statement
    while (label := _LABEL.match(text)) and label.end():
        text = text[label.end():]
    at, qualified = 0, False
    while hit := _QUALIFIER.match(text, at):
        at, qualified = hit.end(), True
    first = _NAME.match(text, at)
    if not first or first[1] in _NOT_A_TYPE:
        return []
    at = first.end()
    while True:  # the rest of the type: ``::name``, ``<...>``, ``* &``
        rest = text[at:].lstrip()
        start = len(text) - len(rest)
        if rest.startswith("::"):
            part = _NAME.match(text, start + 2)
            if not part:
                return []
            at = part.end()
        elif rest.startswith("<") and _skip_angles(text, start) > start:
            at = _skip_angles(text, start)
        else:
            break
    stars = re.compile(r"[\s*&]*(?:\bconst\b[\s*&]*)*").match(text, at)
    assert stars is not None  # every part of the pattern is optional
    separated = stars.end() > at
    at = stars.end()
    if first[1] == "auto" and text.startswith("[", at):  # a structured binding
        close = text.find("]", at)
        return [(n.strip(), True) for n in text[at + 1:close].split(",") if n.strip().isidentifier()] if close > at else []
    found: list[tuple[str, bool]] = []
    # ``unsigned x;``: the qualifier was the whole type and the "type" read is the name.
    if qualified and (not _NAME.match(text, at) or not separated) and re.match(r"\s*(?:[=;,\[{(]|$)", text[first.end():]):
        at = first.start(1)
    elif not separated:
        return []
    while True:
        name = _NAME.match(text, at)
        if not name:
            return found
        at = name.end()
        tail = text[at:].lstrip()
        if tail and tail[0] not in "=({[,:":
            return found
        depth, initialised, more = 0, tail.startswith(("(", "{")), False
        while at < len(text):  # to the comma that starts the next declarator
            ch = text[at]
            depth += 1 if ch in "([{" else -1 if ch in ")]}" else 0
            if ch == "<" and re.search(r"[A-Za-z_]\s*$", text[:at]) and not text.startswith("<<", at):
                at = max(_skip_angles(text, at), at + 1)
                continue
            if not depth and ch == "=":
                initialised = True
            if not depth and ch == ",":
                more = True
                at += 1
                break
            at += 1
        found.append((name[1], initialised))
        if not more:
            return found
        gap = re.compile(r"[\s*&]*").match(text, at)
        assert gap is not None  # the pattern matches the empty string
        at = gap.end()


class _Block:
    line_number: int  # the barrier's number; set for lambda and type blocks

    def __init__(self, kind: str, line: int, start: int = 0, paren: int = 0) -> None:
        self.kind, self.line = kind, line
        self.declared: list[Declaration] = []  # in this block
        self.heading: list[Declaration] = []  # by headers, waiting for their statement to end
        self.owned: list[Declaration] = []  # by the headers this block is the body of
        self.resume = (start, paren)  # where the statement around a lambda goes on


class Scopes:
    def __init__(self, source: str) -> None:
        self._by_name: dict[str, list[Declaration]] = {}
        self._barriers: dict[int, tuple[int, int]] = {}  # number -> (opening line, closing line)
        self._functions: list[tuple[int, int]] = []
        self._lambdas: set[int] = set()
        self._macros = self._loop_macros(source)
        self._read(_blank(source))

    @staticmethod
    def _loop_macros(source: str) -> dict[str, int]:
        """``rep(i, n)`` for ``for (int i = ...)``: macro name -> which argument it declares."""
        found: dict[str, int] = {}
        for macro in _FOR_MACRO.finditer(source):
            params = [p.strip() for p in macro[2].split(",")]
            declared = re.search(r"\bfor\s*\(\s*(?:[A-Za-z_][\w:]*\s+)+([A-Za-z_]\w*)\s*[=:({]", macro[3])
            if declared and declared[1] in params:
                found[macro[1]] = params.index(declared[1])
        return found

    def _read(self, text: str) -> None:
        stack = [_Block("file", 1)]
        line, start, paren, braces = 1, 0, 0, 0
        control: tuple[str, int, int] | None = None  # (keyword, its "(", its line)

        def barrier() -> int:
            return next((b.line_number for b in reversed(stack) if hasattr(b, "line_number")), 0)

        def declare(name: str, after: int, header: bool, initialised: bool) -> None:
            block = stack[-1]
            if not any(b.kind == "code" for b in stack) or block.kind == "type":
                return  # a global or a member
            made = Declaration(name, after, after, header, initialised, barrier())
            (block.heading if header else block.declared).append(made)
            self._by_name.setdefault(name, []).append(made)

        def header_of(keyword: str, inside: str, at_line: int) -> None:
            depth, cut, ranged = 0, len(inside), False
            for index, ch in enumerate(inside):
                depth += 1 if ch in "([{" else -1 if ch in ")]}" else 0
                if not depth and ch == ";":
                    cut = index
                    break
                if keyword == "for" and not depth and ch == ":" and inside[index - 1:index] != ":" != inside[index + 1:index + 2]:
                    cut, ranged = index, True
                    break
            for name, initialised in declarators(inside[:cut]):
                declare(name, at_line, True, initialised or ranged or keyword == "catch")  # what was thrown

        index = 0
        while index < len(text):
            ch = text[index]
            if ch == "\n":
                line += 1
            elif ch in "([":
                if ch == "(" and not paren and not braces:
                    head = text[start:index]
                    while (label := _LABEL.match(head)) and label.end():
                        head = head[label.end():]
                    if hit := _CONTROL.match(head):
                        control = (hit[1], index, line)
                    elif head.strip() in self._macros:
                        control = ("#" + head.strip(), index, line)
                paren += 1
            elif ch in ")]":
                paren -= 1
                if control and not paren and ch == ")":
                    inside = text[control[1] + 1:index]
                    if control[0].startswith("#"):
                        args = inside.split(",")
                        position = self._macros[control[0][1:]]
                        if position < len(args) and args[position].strip().isidentifier():
                            declare(args[position].strip(), control[2], True, True)
                    else:
                        header_of(control[0], inside, control[2])
                    control, start = None, index + 1
            elif ch == "{":
                head = text[start:index]
                stripped = head
                while (label := _LABEL.match(stripped)) and label.end():
                    stripped = stripped[label.end():]
                block = None
                if _LAMBDA.search(head):
                    for name, _ in declarators(stripped):  # ``auto f = [&](int i) {``
                        pending = Declaration(name, line, line, False, True, barrier())
                        if any(b.kind == "code" for b in stack):
                            stack[-1].declared.append(pending)
                            self._by_name.setdefault(name, []).append(pending)
                    block = _Block("lambda", line, start, paren)
                    block.line_number = len(self._barriers) + 1
                    self._barriers[block.line_number] = (line, line)
                    self._lambdas.add(block.line_number)
                elif not paren and not braces and _TYPE_BLOCK.match(stripped):
                    block = _Block("type", line, start, paren)
                    block.line_number = len(self._barriers) + 1
                    self._barriers[block.line_number] = (line, line)
                elif not paren and not braces and (
                        not stripped.strip() or _CODE_HEADER.search(head) or re.search(r"\)\s*:[^;]*[)}]\s*$", head)):
                    block = _Block("code", line, start, paren)
                    block.owned, stack[-1].heading = stack[-1].heading, []
                if block is None:
                    braces += 1  # a braced initialiser, part of the statement
                else:
                    stack.append(block)
                    start, paren = index + 1, 0
            elif ch == "}":
                if braces:
                    braces -= 1
                elif len(stack) > 1:
                    block = stack.pop()
                    for made in (*block.declared, *block.heading, *block.owned):
                        made.end = line
                    if block.kind == "code" and not any(b.kind == "code" for b in stack):
                        self._functions.append((block.line, line))
                    if block.kind in {"lambda", "type"}:
                        self._barriers[block.line_number] = (block.line, line)
                    if block.kind == "lambda":
                        start, paren = block.resume  # the statement around it goes on
                    else:
                        start = index + 1
            elif ch == ";" and not paren and not braces:
                statement = text[start:index]
                for name, initialised in declarators(statement):
                    # A lambda's own declaration ends here, with the lines of its body before it.
                    held = next((d for d in stack[-1].declared if d.name == name and d.after >= line - statement.count("\n")), None)
                    if held is not None:
                        held.after = line
                    else:
                        declare(name, line, False, initialised)
                for made in stack[-1].heading:  # a header whose body was this one statement
                    made.end = line
                stack[-1].heading = []
                start = index + 1
            index += 1
        for block in stack:  # unbalanced source: in scope to the end
            for made in (*block.declared, *block.heading, *block.owned):
                made.end = line

    def _barrier_at(self, line: int) -> int:
        inside = [(low, number) for number, (low, high) in self._barriers.items() if low < line < high]
        return max(inside)[1] if inside else 0

    def closes_body(self, line: int) -> bool:
        """Whether ``line`` is the closing brace of a function or lambda, where ``return`` lands."""
        return (any(high == line for _, high in self._functions)
                or any(self._barriers[number][1] == line for number in self._lambdas))

    def declared_on(self, line: int) -> list[Declaration]:
        """What the statement ending on ``line`` declares into a block that goes on below it (no
        loop or ``if`` headers, nothing inside a lambda written on the line)."""
        barrier = self._barrier_at(line)
        return [d for found in self._by_name.values() for d in found
                if d.after == line < d.end and not d.header and d.barrier == barrier]

    def declared_lines(self, name: str, line: int) -> list[int]:
        """Every line declaring ``name`` in the function that holds ``line``."""
        low, high = next(((low, high) for low, high in self._functions if low <= line <= high), (1, 0))
        return [d.after for d in self._by_name.get(name, []) if low <= d.after <= high]

    def declaration(self, name: str, line: int, returning: bool = False) -> Declaration | None | Literal[False]:
        """The declaration of ``name`` in scope on ``line``; False when none is, None when unknown.

        ``returning``: the program came back to this line from further down, so
        what a loop header on it declares already exists. A lambda sees what existed
        where it was written (its captures), whose values are not judged.
        """
        function = next(((low, high) for low, high in self._functions if low <= line <= high), None)
        if function is None:
            return None
        here = [d for d in self._by_name.get(name, []) if function[0] <= d.after <= function[1]]
        if not here:
            return None
        barrier = self._barrier_at(line)
        opened = self._barriers[barrier][0] if barrier in self._lambdas else 0
        visible, captured = [], []
        for made in here:
            closing = made.barrier and self._barriers[made.barrier][1] == line
            if made.barrier != barrier and not closing:
                if opened and made.after < opened <= made.end:
                    captured.append(replace(made, initialised=True))
                continue
            if made.after < line <= made.end or (made.header and returning and made.after == line):
                visible.append(made)
        found = visible or captured  # its own declaration hides a captured one
        return max(found, key=lambda d: d.after) if found else False
