"""Lambda and operator bodies in the user's C++ source.

Stepping over a library function (``std::function``, ``sort``, a heap push)
also runs over the user code it calls back into. A standing breakpoint on each
callable's first body line observes those calls however they are reached.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

_NOISE = re.compile(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\\n])*"|' r"'(?:\\.|[^'\\\n])+'", re.S)
_LAMBDA = re.compile(
    r"\[[^\[\]\n]*\]\s*(?:\([^()]*(?:\([^()]*\)[^()]*)*\))?\s*(?:mutable\s*)?(?:noexcept\s*)?(?:->\s*[\w:<>,&\*\s]+?)?\{"
)
_OPERATOR = re.compile(r"\boperator\s*(?:\(\)|<=>|[<>=!]=?)\s*\([^()]*(?:\([^()]*\)[^()]*)*\)[^{};]*\{")
_BOUND = re.compile(r"(?:\bauto|\bfunction\s*<[^;=]*>)\s*&?\s*([A-Za-z_]\w*)\s*=\s*$")


@dataclass(frozen=True)
class Callable_:
    name: str
    first: int  # first line of the body that holds code
    last: int  # line of the closing brace
    is_lambda: bool
    header: int  # line that opens it


def _blank(match: re.Match[str]) -> str:
    return re.sub(r"[^\n]", " ", match.group(0))


def find_callables(source: str) -> list[Callable_]:
    text = _NOISE.sub(_blank, source)
    found: list[Callable_] = []
    for pattern, is_lambda in ((_LAMBDA, True), (_OPERATOR, False)):
        for hit in pattern.finditer(text):
            opening = hit.end() - 1
            depth, closing = 0, None
            for i in range(opening, len(text)):
                if text[i] == "{":
                    depth += 1
                elif text[i] == "}":
                    depth -= 1
                    if depth == 0:
                        closing = i
                        break
            if closing is None:
                continue
            body = re.search(r"\S", text[opening + 1:closing])
            first = text.count("\n", 0, opening + 1 + (body.start() if body else 0)) + 1
            if is_lambda:
                bound = _BOUND.search(text[:hit.start()])
                name = bound.group(1) if bound else "lambda"
            else:
                name = "operator"
            found.append(Callable_(name, first, text.count("\n", 0, closing) + 1, is_lambda,
                                   text.count("\n", 0, hit.start()) + 1))
    return found


def lambda_name(callables: list[Callable_], line: int) -> str:
    """The binding of the innermost lambda holding ``line``.

    A stop on the header line is that lambda's, before its first statement, unless
    another lambda's body holds the line too: there it is taken to be the outer
    one running the definition.
    """
    lambdas = [c for c in callables if c.is_lambda]
    inside = [c for c in lambdas if c.first <= line <= c.last] \
        or [c for c in lambdas if c.header <= line <= c.last]
    return min(inside, key=lambda c: c.last - c.first).name if inside else "lambda"
