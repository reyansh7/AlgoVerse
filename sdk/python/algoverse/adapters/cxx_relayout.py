"""A line the debugger can only step as one thing, compiled as several so each statement is recorded.

Only newlines are added, after ``;``, ``{`` and ``}``, and only on the lines a single step would
collapse. The program is the same program; the recording is told the user's own lines and text.
"""
from __future__ import annotations

import hashlib
import re
from typing import Any

from .cxx_loops import _code
from .cxx_source import DENSE_LINE, rewritten_on, statements_on

# What lets a program tell where its own text sits, or depend on a file beside it.
_SEES_LAYOUT = re.compile(
    r"__LINE__|__FILE__|__BASE_FILE__|__builtin_(?:LINE|FILE|COLUMN)|source_location|\bassert\s*\(|assert\.h|<cassert>"
    r"""|#[ \t]*include[ \t]*"|//[^\n]*\\[ \t\r]*$""", re.M)

# Text that newlines must not enter (comments, literals, preprocessor lines), and the marks that matter.
_TOKEN = re.compile(
    r"//[^\n]*"
    r"|/\*.*?\*/"
    r'|R"(?P<mark>[^()\\\s]{0,16})\(.*?\)(?P=mark)"'
    r"|(?<!\w)\d(?:'?[\w.])*"  # a number, with its digit separators
    r'|"(?:\\.|[^"\\\n])*"'
    r"|'(?:\\.|[^'\\\n])*'"
    r"|^[ \t]*#(?:\\\r?\n|[^\n])*"
    r"|[()\[\]{};\n]", re.S | re.M)

_CARRIES_ON = re.compile(r"[ \t\r]*(?:\n|//|;|,|\)|else\b|while\b)")
_LOOP = re.compile(r"\b(?:for|while|do)\b")
_LINE_SAID = re.compile(r"\bline (\d+)\b")


def _split(source: str, dense: set[int]) -> tuple[str, list[int]]:
    tokens = list(_TOKEN.finditer(source))
    # A brace opens a block when a statement ends inside it; an initialiser list holds none.
    blocks: set[int] = set()
    open_braces: list[list[Any]] = []
    for token in tokens:
        if token[0] == "{":
            open_braces.append([token.start(), False])
        elif token[0] == ";" and open_braces:
            open_braces[-1][1] = True
        elif token[0] == "}" and open_braces:
            start, holds = open_braces.pop()
            if holds:
                blocks.update((start, token.start()))
                if open_braces:
                    open_braces[-1][1] = True
    out: list[str] = []
    lines = [1]  # the user's line of each new line
    at, line, depth = 0, 1, 0
    for token in tokens:
        out.append(source[at:token.end()])
        at, mark = token.end(), token[0]
        for _ in range(mark.count("\n")):
            line += 1
            lines.append(line)
        if mark in ("(", "["):
            depth += 1
        elif mark in (")", "]"):
            depth -= 1
        elif line in dense and depth <= 0:
            cut = (mark == ";" and not re.match(r"[ \t\r]*(?:\n|//)", source[at:at + 80])
                   or mark == "{" and token.start() in blocks and not re.match(r"[ \t\r]*(?:\n|//)", source[at:at + 80])
                   or mark == "}" and token.start() in blocks and not _CARRIES_ON.match(source, at))
            if cut:
                out.append("\n")
                lines.append(line)
    out.append(source[at:])
    return "".join(out), lines


def _collapses(line: str) -> bool:
    """Whether one step would hide what ``line`` did. A line with a loop on it is left to the limits
    a one-line loop has, unless the file is packed: splitting it would step through every turn."""
    if statements_on(line) >= DENSE_LINE:
        return True
    return bool(rewritten_on(line)) and not _LOOP.search(_code(line))


def planned(source: str) -> tuple[str, list[int]] | None:
    """The text to compile instead of ``source``, with each of its lines' number in ``source``.

    None when no line needs it, or the program could tell the difference.
    """
    if _SEES_LAYOUT.search(source):
        return None
    dense = {number for number, text in enumerate(source.split("\n"), 1) if _collapses(text)}
    if not dense:
        return None
    text, lines = _split(source, dense)
    return (text, lines) if len(lines) > source.count("\n") + 1 else None


class Written:
    """The user's file, for a recording made from the copy ``planned`` describes."""

    def __init__(self, path: str, text: str, lines: list[int]) -> None:
        self.path, self.text, self.lines = path, text, lines

    def _line(self, number: int) -> int:
        return self.lines[number - 1] if 0 < number <= len(self.lines) else number

    def restore(self, events: list[dict[str, Any]]) -> None:
        """Say the user's path, text and line numbers. Events share their places, so each is replaced."""
        for event in events:
            if event["k"] == "session":
                event["entry"] = self.path
            elif event["k"] == "source":
                event.update(path=self.path, text=self.text,
                             sha256=hashlib.sha256(self.text.encode("utf-8")).hexdigest())
            for key, field in (("loc", "l"), ("fn", "line")):
                held = event.get(key)
                if isinstance(held, dict) and field in held:
                    event[key] = {**held, field: self._line(held[field])}
            for key in ("detail", "message"):
                if isinstance(event.get(key), str):
                    event[key] = _LINE_SAID.sub(lambda said: f"line {self._line(int(said[1]))}", event[key])
