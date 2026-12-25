"""What a line of C or C++ source says, read from its text alone."""

from __future__ import annotations

import re
from functools import lru_cache
from .cxx_loops import _code
from .cxx_scopes import _blank, declarators


# A name that a source line actually stores into. Comparisons (==, !=) do not count.
_WRITTEN = re.compile(
    r"(?:\+\+|--|>>)\s*([A-Za-z_]\w*)"
    r"|([A-Za-z_]\w*)\s*(?:\+\+|--|(?:[+\-*/%&|^]|<<|>>)?=(?!=))"
    r"|(?<![&])&([A-Za-z_]\w*)"  # scanf("%d", &n) and other pointer writes
)


_BINDING = re.compile(r"\bauto\s*(?:&&|&)?\s*\[([^\]]+)\]")


def bound_names(code: str) -> set[str]:
    """The names a structured binding (``auto& [k, v]``) declares."""
    return {name.strip() for hit in _BINDING.findall(code) for name in hit.split(",") if name.strip()}


_CAUGHT = re.compile(r"\bcatch\s*\([^()]*?\b([A-Za-z_]\w*)\s*\)")


def names_written(line: str) -> set[str]:
    """Names a C/C++ line assigns. Used so an unread local is not shown as a value."""
    code = _code(line)
    # ``for (int x : xs)`` binds x with no assignment operator in sight.
    found: set[str] = set(_RANGE_FOR.findall(code))
    found.update(bound_names(code))
    found.update(_CAUGHT.findall(code))  # a handler's parameter holds what was thrown
    for groups in _WRITTEN.findall(code):
        name = next((g for g in groups if g), "")
        if name and name not in {"if", "while", "for", "return", "switch"}:
            found.add(name)
    return found


_TYPED_NAME = (r"(?:(?:const|unsigned|signed|long|short|struct)\s+)*"
               r"[A-Za-z_][\w:]*(?:\s*<[^;()]*>)?(?:\s*[*&]+\s*|\s+)([A-Za-z_]\w*)\s*")


_FOR_DECLARES = re.compile(r"\bfor\s*\(\s*" + _TYPED_NAME + r"[=:{]")


_RANGE_FOR_NAMED = re.compile(r"\bfor\s*\(\s*" + _TYPED_NAME + r":(?!:)")


_RANGE_FOR_BOUND = re.compile(r"\bfor\s*\(\s*[^:;()]*?\[\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\]\s*:(?!:)")


class _RangeFor:
    """The variables a range-for line declares: one name, or the names of a structured binding."""

    @staticmethod
    def findall(code: str) -> list[str]:
        named = _RANGE_FOR_NAMED.findall(code)
        if named:
            return named
        bound = _RANGE_FOR_BOUND.search(code)
        return [n.strip() for n in bound[1].split(",")] if bound else []

    @classmethod
    def search(cls, code: str):
        names = cls.findall(code)
        return (None, *names) if names else None


_RANGE_FOR = _RangeFor()


_LINE_DECLARES = re.compile(
    r"^\s*(?!(?:return|delete|else|case|goto|throw|static)\b)" + _TYPED_NAME + r"(?:;|=(?!=)|,|\{|\()")


def unset_on_arrival(line: str, from_above: bool) -> set[str]:
    """Names that ``line`` is about to declare, so they hold nothing yet.

    A ``for`` header declares only when the loop is entered, which is when the
    frame arrives from a line above it.
    """
    code = _code(line)
    declared = _LINE_DECLARES.match(code)
    if declared:
        # Only what is declared: a name the line reads or assigns again keeps the value it has.
        return {declared[1], *(name for statement in code.split(";") for name, _ in declarators(statement.strip()))}
    loop = _FOR_DECLARES.search(code)
    if re.match(r"\s*for\b", code):  # a binding in a loop header exists once the loop is entered
        return ({loop[1]} if loop else set()) | bound_names(code) if from_above else set()
    return bound_names(code)


_LINE_IDENT = re.compile(r"\b[A-Za-z_]\w*\b")


_LINE_SKIP = {
    "if", "for", "while", "return", "int", "auto", "const", "void", "struct", "class",
    "using", "else", "switch", "case", "new", "this", "long", "short", "bool", "char",
    "true", "false", "std", "unsigned", "signed", "sizeof",
}


# What ``whatis`` prints for a number or a function. Neither has elements, so
# probing one for a container layout only costs failed round trips.
_NO_ELEMENTS = re.compile(
    r"type = (?:(?:const|volatile|unsigned|signed|char|short|int|long|bool|float|double|wchar_t|void) *)+&{0,2}"
    r"|type = .*\)(?: const)?"
)


def may_hold_elements(type_text: str) -> bool:
    """False when ``whatis`` found nothing, a number or a function."""
    text = type_text.strip()
    return bool(text) and not _NO_ELEMENTS.fullmatch(text)


def line_idents(line: str) -> set[str]:
    """Identifiers on a source line. The next stop re-reads these containers,
    because a stop is the start of the new line: the previous line has finished."""
    code = _code(line)
    return {name for name in _LINE_IDENT.findall(code) if name not in _LINE_SKIP}


def declaration_lines(src_lines: list[str], name: str) -> list[int]:
    """Line numbers that declare ``name`` with a type, C or C++."""
    declares = re.compile(
        rf"^\s*(?!return\b|delete\b|else\b|case\b)(?:(?:const|static|struct|unsigned|signed|long|short)\s+)*"
        rf"[A-Za-z_][\w:]*(?:\s*<[^()]*>)?(?:\s*[*&]+\s*|\s+){re.escape(name)}\s*(?:\(|\{{|;|=(?!=)|\[|,)"
    )
    return [i for i, line in enumerate(src_lines, 1) if declares.match(line)]


# What may stand between a header's parameter list and its body; a call is followed by something else.
_THEN_BODY = re.compile(
    r"\s*(?:(?:const|volatile|noexcept|override|final|mutable|throw|__attribute__|&&?|[A-Z_][A-Z0-9_]+)(?!\w)\s*"
    r"(?:\((?:[^()]|\([^()]*\))*\))?\s*)*"
    r"(?:->(?:[^;{}=()]|\([^()]*\))*|(?:where|requires)\b[^;{}]*|:(?!:)[^;]*?)?\{")


@lru_cache(maxsize=4096)
def _heads_a_body(rows: tuple[str, ...], header: re.Pattern[str]) -> bool:
    """Whether the first of ``rows`` opens a parameter list, matched by ``header``, that a body follows."""
    for hit in header.finditer(_code(rows[0])):
        text = " ".join(map(_code, rows))
        depth = 0
        for index in range(hit.end() - 1, len(text)):
            depth += {"(": 1, ")": -1}.get(text[index], 0)
            if not depth:
                if _THEN_BODY.match(text, index + 1):
                    return True
                break
    return False


_LOOPS = ("for", "while", "goto")
_DEFINE = re.compile(r"^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)((?:[^\n]*\\\n)*[^\n]*)", re.M)
_QUOTED_INCLUDE = re.compile(r'^[ \t]*#[ \t]*include[ \t]*"', re.M)
_BUILT_IN = r"(?:int|long|short|char|bool|float|double|unsigned|signed|size_t|u?int(?:8|16|32|64)_t)"
# A destructor or an operator of the program's own runs without being named where it runs.
_UNSEEN_CALLS = re.compile(r"\boperator\b|~\s*[A-Za-z_]\w*\s*\(")


@lru_cache(maxsize=8)
def _code_lines(source: str) -> tuple[str, ...]:
    """The source with comments, literals and preprocessor lines blanked."""
    return tuple(_blank(source).split("\n"))


@lru_cache(maxsize=8)
def _loop_words(source: str) -> re.Pattern[str]:
    """``for``, ``while``, ``goto`` and every macro of the file that stands for one of them."""
    words = set(_LOOPS)
    defines = _DEFINE.findall(source)
    while True:
        more = {name for name, body in defines if name not in words and words & set(re.findall(r"\w+", body))}
        if not more:
            return re.compile(rf"\b(?:{'|'.join(sorted(words))})\b")
        words |= more


def declared_static(source: str, line: int) -> bool:
    """Whether the declaration that names something on ``line`` is ``static``: the word may be
    on an earlier line of the same statement."""
    code = _code_lines(source)
    first = line - 1
    while first > 0 and code[first - 1].strip() and code[first - 1].rstrip()[-1] not in ";{}:":
        first -= 1
    return any(re.search(r"\bstatic\b", text) for text in code[first:line])


@lru_cache(maxsize=1024)
def runs_straight(source: str, func: str, line: int) -> bool:
    """Whether one call of ``func``, which holds ``line``, cannot reach any statement twice.
    False when that cannot be told from this file."""
    if _QUOTED_INCLUDE.search(source):  # a macro from there may be a loop
        return False
    code = list(_code_lines(source))
    start = function_start(code, func, line)  # not ``body_start``: ``line`` may close the body
    depth, opened = 0, False
    for number in range(start, len(code) + 1):
        for ch in code[number - 1]:
            if ch == "{":
                depth, opened = depth + 1, True
            elif ch == "}" and opened:
                depth -= 1
                if not depth:
                    return number >= line and not _loop_words(source).search("\n".join(code[start - 1:number]))
    return False


def runs_no_code_of_the_programs(source: str, text: str) -> bool:
    """Whether the statements ``text`` can run no function of the program: no brackets, every
    name in them of a built-in type, and no destructor or operator of the program's own."""
    whole = "\n".join(_code_lines(source))
    return "(" not in text and not _UNSEEN_CALLS.search(whole) and all(
        re.search(rf"\b{_BUILT_IN}\b[^;(){{}}<>]*?\b{name}\b(?!\s*\()", whole)
        for name in set(re.findall(r"\b[A-Za-z_]\w*", _code(text))))


def function_start(src_lines: list[str], func: str, line: int) -> int:
    """The header line of ``func`` above ``line``, or 1 when it is not found."""
    names = re.findall(r"[A-Za-z_]\w*", func.split("[abi:", 1)[0].split("(", 1)[0].split("<", 1)[0])
    if names:
        # ``operator()`` and ``operator[]`` have brackets of their own before the parameters.
        symbol = r"\s*(?:\(\s*\)|\[\s*\]|[^\s\w()\[\]]{1,3})?" if names[-1] == "operator" else ""
        header = re.compile(rf"\b{re.escape(names[-1])}{symbol}\s*\(")
        for number in range(min(line, len(src_lines)), 0, -1):
            if names[-1] in src_lines[number - 1] and _heads_a_body(tuple(src_lines[number - 1:number + 20]), header):
                return number
    return 1


_CODE_NOISE = re.compile(r"""//.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'""")


def body_start(src_lines: list[str], line: int) -> int:
    """The line opening the function or lambda body that holds ``line``."""
    opened: list[int | None] = []  # per open brace: its line if it opens a body
    header = ""
    for number, text in enumerate(src_lines[:line], 1):
        for ch in _code(text):
            if ch == "{":
                block = re.match(r"\s*(?:else\s+)?(?:if|for|while|switch|catch)\b", header)
                body = not block and re.search(
                    r"(?:\)|\])\s*(?:(?:const|noexcept|override|final|mutable)\b\s*)*(?:->\s*[^{}();]+)?$", header)
                opened.append(number if body else None)
                header = ""
            elif ch == "}":
                if opened:
                    opened.pop()
                header = ""
            elif ch == ";" and header.count("(") == header.count(")"):
                header = ""
            else:
                header += ch
        header += " "
    return next((at for at in reversed(opened) if at is not None), line)


_INITIALISER = re.compile(r"(?:(?<!:):(?!:)|,|^)\s*([A-Za-z_]\w*)\s*[({]")


def member_initialisers(line: str) -> set[str]:
    """Members a line of a constructor's initialiser list sets: ``: size(0), head{nullptr}``."""
    code = _code(line).strip()
    return set() if code.endswith(";") else set(_INITIALISER.findall(code))


_CLASS_HEAD = re.compile(r"\b(?:struct|class)\s+([A-Za-z_]\w*)\s*(?:final\s*)?(?::[^{};()]*)?\{")


_INIT_ITEM = re.compile(r"\s*[\w:]+(?:\s*<[^<>;{}]*>)?\s*(?=[({])")


def _past_bracket(code: str, i: int) -> int:
    """The index after the bracket that closes the one at ``i``."""
    depth = 0
    for j in range(i, len(code)):
        depth += 1 if code[j] in "([{" else -1 if code[j] in ")]}" else 0
        if depth == 0:
            return j + 1
    return len(code)


def constructor_lines(src_lines: list[str], user_fns: set[str]) -> set[int]:
    """Lines that head a constructor written here which does more than store its arguments: it has
    a body, or its initialiser list calls a function of the program."""
    code = "\n".join(_code(line) for line in src_lines)
    found: set[int] = set()
    for name in set(_CLASS_HEAD.findall(code)):
        for hit in re.finditer(rf"(?<![\w~]){name}\s*\(", code):
            i = _past_bracket(code, hit.end() - 1)
            qualifier = re.compile(r"\s*(?:noexcept\b(?:\s*\([^()]*\))?)?\s*").match(code, i)
            i = qualifier.end() if qualifier else i
            listed = ""
            if code.startswith(":", i):
                i += 1
                while item := _INIT_ITEM.match(code, i):
                    end = _past_bracket(code, item.end())
                    listed += code[item.end():end]
                    i = len(code) - len(code[end:].lstrip())
                    if not code.startswith(",", i):
                        break
                    i += 1
            if not code.startswith("{", i):
                continue
            if not code[i + 1:].lstrip().startswith("}") or user_fns.intersection(re.findall(r"([A-Za-z_]\w*)\s*\(", listed)):
                found.add(code.count("\n", 0, hit.start()) + 1)
    return found


def is_constructor(func: str) -> bool:
    """``Box::Box`` or ``ns::Tree<int>::Tree``: the member function named after its class."""
    while (plain := re.sub(r"<[^<>]*>", "", func)) != func:
        func = plain
    parts = func.split("::")
    return len(parts) > 1 and parts[-1] == parts[-2]


def detour_to_end(src_lines: list[str], func: str, prev: int | None, line: int) -> bool:
    """True when a stop on ``func``'s closing brace cannot be the end of it.

    GCC can give the clean-up of a statement's temporaries the line of the
    function's closing brace, so GDB stops there in the middle of a statement.
    A plain statement followed by another one in its block cannot flow to the
    end of the function.
    """
    if not prev or not 1 <= prev < line <= len(src_lines):
        return False
    done = _CODE_NOISE.sub("", src_lines[prev - 1]).strip()
    if not done.endswith(";") or re.search(r"\b(return|throw|break|continue|goto|exit|abort)\b", done):
        return False
    following = next(
        (text for text in (_CODE_NOISE.sub("", later).strip() for later in src_lines[prev:line]) if text), ""
    )
    if not following or following.startswith(("}", "else", "case", "default")):
        return False
    start = function_start(src_lines, func, line)
    depth, opened = 0, False
    for number in range(start, line + 1):
        for char in _CODE_NOISE.sub("", src_lines[number - 1]):
            if char == "{":
                depth, opened = depth + 1, True
            elif char == "}":
                depth -= 1
                if opened and depth == 0:
                    return number == line
    return False


# A line holding this many statements is a program packed together, not a line or two of setup.
DENSE_LINE = 8


def statements_on(line: str) -> int:
    """How many statements end on ``line``: the semicolons outside brackets, strings and comments."""
    depth = count = 0
    for char in _code(line):
        depth += 1 if char in "([" else -1 if char in ")]" else 0
        count += char == ";" and depth <= 0
    return count


_GROWS_OR_SHRINKS = re.compile(
    r"(?<![\w.>])([A-Za-z_]\w*)\s*\.\s*(?:push|pop|push_back|pop_back|push_front|pop_front|emplace|emplace_back|insert|erase)\s*\(")


def rewritten_on(line: str) -> str | None:
    """A variable or container that two statements of ``line`` both change: what it held in between
    is never seen. A member or element is left out, since the next one may belong to another object."""
    code = _code(line)
    depth = start = 0
    changed: set[str] = set()
    for i, char in enumerate(code):
        depth += 1 if char in "([" else -1 if char in ")]" else 0
        if char != ";" or depth > 0:
            continue
        statement, start = code[start:i].strip(" \t{}"), i + 1
        if re.match(r"(?:else|case|default)\b", statement):
            continue  # an alternative to the statement before, not a step after it
        here = {name for name in names_written(statement) if re.search(rf"(?<![\w.>]){name}\b", statement)}
        here.update(_GROWS_OR_SHRINKS.findall(statement))
        if both := sorted(changed & here):
            return both[0]
        changed |= here
    return None


def packed_lines(src_lines: list[str], stepped: set[int]) -> list[str]:
    """What to say about the lines the run stepped on that hold more than one step can show."""
    said = []
    for number in sorted(stepped):
        line = src_lines[number - 1] if 1 <= number <= len(src_lines) else ""
        held, twice = statements_on(line), rewritten_on(line)
        if held >= DENSE_LINE or twice:
            why = f"holds {held} statements" if held >= DENSE_LINE else f"changes {twice} more than once"
            said.append(f"line {number} {why}; it is recorded as one step, so what "
                        "the program held in between is not shown")
    return said
