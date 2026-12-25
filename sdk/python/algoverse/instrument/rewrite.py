"""
AST rewriting for control-flow instrumentation (Trace IR v0.3).

``sys.settrace`` can tell us *which line ran*. It cannot tell us that a
condition was false, which loop we are in, or which iteration this is — those
are the facts that previously had to be reconstructed by guessing from
variable movement. This module recovers them by rewriting the source before
execution, so the trace records what the program actually did.

Design
------

The rewriter is deliberately conservative. It transforms exactly five node
types and leaves every other construct untouched:

==================  ========================================================
``If``              ``if T:``  ->  ``if _av.branch(T, id, kind, label):``
``While``           test wrapped to emit an iteration; enter/exit bracketed
``For``             iterable wrapped in a counting generator
``Break``           preceded by a ``break`` event for the enclosing loop
``Continue``        preceded by a ``continue`` event
==================  ========================================================

Loop bracketing uses ``try/finally`` so ``return``, ``break`` and exceptions
all produce a ``loop.exit``. Without the ``finally`` a ``return`` inside a
loop would leave the loop permanently open in the reconstructed state.

Identity
--------

Loop and scope ids are derived from source position (``L<line>c<col>``), not
from a counter. They are therefore stable across runs of the same source,
which is what makes traces of the same program comparable. Two different runs
of the same loop share an id; that is intended — the id names the *syntactic*
loop, and ``loop.enter``/``loop.exit`` pairs delimit the instances.

What it does not do
-------------------

Expression-level instrumentation is not attempted. Wrapping every subexpression
would multiply event volume by an order of magnitude for marginal
reconstruction value, and the IR has no ``expression.evaluate`` event for it
to emit. Comparisons, assignments and indexing continue to be observed through
the structure proxies and ``sys.settrace``.

Failure is explicit
-------------------

If a function cannot be rewritten — no retrievable source, a closure over
free variables, a syntax the rewriter does not model — ``rewrite_function``
raises :class:`RewriteUnsupported`. Callers fall back to the ``sys.settrace``
path and the trace simply lacks control-flow events. It must never emit
fabricated ones: a trace that claims to know a branch outcome it never
observed is worse than a trace that stays silent.
"""

from __future__ import annotations

import ast
import inspect
import textwrap
from typing import Any, Callable, Iterable, Iterator, Optional

__all__ = [
    "ControlFlowEmitter",
    "RewriteUnsupported",
    "can_rewrite",
    "rewrite_function",
]

#: Name the rewritten code uses to reach the emitter. Chosen to be unlikely to
#: collide with user identifiers; the rewriter also refuses source that uses it.
RUNTIME_NAME = "__algoverse_cf__"


class RewriteUnsupported(Exception):
    """Raised when a function cannot be safely rewritten.

    Carries a human-readable reason so the caller can report *why* control-flow
    events are missing instead of leaving the user guessing.
    """


def _node_id(prefix: str, node: ast.AST) -> str:
    line = getattr(node, "lineno", 0)
    col = getattr(node, "col_offset", 0)
    return f"{prefix}{line}c{col}"


def _reraise_if_timeout(exc: BaseException) -> None:
    """``except Exception`` must not swallow the session timeout."""
    if isinstance(exc, TimeoutError):
        raise exc


def _label(node: ast.AST, source_lines: list[str]) -> Optional[str]:
    """Best-effort source text for a condition or iterable.

    ``ast.unparse`` is 3.9+, which matches the SDK floor, but it can still
    fail on exotic nodes; a missing label is not worth failing a rewrite over.
    """
    try:
        text = ast.unparse(node)
    except Exception as exc:
        _reraise_if_timeout(exc)
        return None
    text = " ".join(text.split())
    return text if len(text) <= 120 else f"{text[:117]}..."


class ControlFlowEmitter:
    """Runtime target of the calls the rewriter injects.

    Every method is called from inside user code, so each one must be cheap
    and must never raise: an instrumentation bug should degrade the trace, not
    break the program being observed.
    """

    def __init__(self, trace: Any) -> None:
        self._trace = trace
        # Per-loop iteration counters, keyed by loop id. A recursive function
        # re-entering the same syntactic loop resets on loop_enter, which is
        # correct: each entry is a fresh instance of that loop.
        self._counts: dict[str, int] = {}
        self._depth: dict[str, int] = {}

    # -- conditions -----------------------------------------------------

    def branch(self, value: Any, kind: str, label: Optional[str], line: int) -> Any:
        """Record the observed truthiness and return the original value.

        Returns ``value`` unchanged rather than ``bool(value)`` so that
        rewriting cannot alter semantics for objects with custom ``__bool__``
        or for ``if x := f():``-style uses.
        """
        try:
            self._trace.branch(bool(value), kind=kind, label=label, line=line)
        except Exception as exc:
            _reraise_if_timeout(exc)
        return value

    # -- loops ----------------------------------------------------------

    def loop_enter(self, loop_id: str, kind: str, label: Optional[str], line: int) -> None:
        self._counts[loop_id] = 0
        self._depth[loop_id] = self._depth.get(loop_id, 0) + 1
        try:
            self._trace.loop_enter(loop_id, kind=kind, label=label, line=line)
        except Exception as exc:
            _reraise_if_timeout(exc)

    def loop_test(self, value: Any, loop_id: str, line: int) -> Any:
        """While-loop test: emit an iteration only when the body will run."""
        if value:
            n = self._counts.get(loop_id, 0)
            self._counts[loop_id] = n + 1
            try:
                self._trace.loop_iteration(loop_id, n, line=line)
            except Exception as exc:
                _reraise_if_timeout(exc)
        return value

    def loop_iter(self, iterable: Iterable[Any], loop_id: str, line: int) -> Iterator[Any]:
        """For-loop iterable: emit one iteration per yielded item.

        A generator, so laziness and early ``break`` are preserved — the
        original iterable is never drained ahead of the loop body.
        """
        n = 0
        for item in iterable:
            self._counts[loop_id] = n + 1
            try:
                self._trace.loop_iteration(loop_id, n, value=_safe_value(item), line=line)
            except Exception as exc:
                _reraise_if_timeout(exc)
            n += 1
            yield item

    def loop_exit(self, loop_id: str, line: int) -> None:
        iterations = self._counts.get(loop_id, 0)
        self._depth[loop_id] = max(0, self._depth.get(loop_id, 1) - 1)
        try:
            self._trace.loop_exit(loop_id, iterations=iterations, line=line)
        except Exception as exc:
            _reraise_if_timeout(exc)

    def loop_break(self, loop_id: Optional[str], line: int) -> None:
        try:
            self._trace.loop_break(loop_id=loop_id, line=line)
        except Exception as exc:
            _reraise_if_timeout(exc)

    def loop_continue(self, loop_id: Optional[str], line: int) -> None:
        try:
            self._trace.loop_continue(loop_id=loop_id, line=line)
        except Exception as exc:
            _reraise_if_timeout(exc)

    # -- scopes ---------------------------------------------------------

    def scope_enter(self, scope_id: str, kind: str, name: Optional[str], line: int) -> None:
        try:
            self._trace.scope_enter(scope_id, kind=kind, name=name, line=line)
        except Exception as exc:
            _reraise_if_timeout(exc)

    def scope_exit(self, scope_id: str, line: int) -> None:
        try:
            self._trace.scope_exit(scope_id, line=line)
        except Exception as exc:
            _reraise_if_timeout(exc)


def _safe_value(item: Any) -> Any:
    """Keep only JSON-safe scalars out of loop items.

    A loop over objects would otherwise push unserializable values into the
    trace. Dropping them is correct: the iteration event still records that
    the pass happened.
    """
    if isinstance(item, bool) or item is None:
        return item
    if isinstance(item, (int, float, str)):
        return item
    return None


class _ControlFlowRewriter(ast.NodeTransformer):
    """Inject control-flow event calls into a function body."""

    def __init__(self, source_lines: list[str], *, instrument_scopes: bool) -> None:
        self._lines = source_lines
        self._instrument_scopes = instrument_scopes
        self._loop_stack: list[str] = []
        #: Set when a nested function is encountered, so callers can report
        #: that its interior was left uninstrumented rather than implying
        #: coverage the trace does not have.
        self.skipped_nested: list[str] = []

    # -- helpers --------------------------------------------------------

    def _call(self, method: str, args: list[ast.expr], node: ast.AST) -> ast.Call:
        call = ast.Call(
            func=ast.Attribute(
                value=ast.Name(id=RUNTIME_NAME, ctx=ast.Load()),
                attr=method,
                ctx=ast.Load(),
            ),
            args=args,
            keywords=[],
        )
        return ast.copy_location(call, node)

    def _const(self, value: Any, node: ast.AST) -> ast.expr:
        return ast.copy_location(ast.Constant(value=value), node)

    def _stmt(self, call: ast.Call, node: ast.AST) -> ast.stmt:
        return ast.copy_location(ast.Expr(value=call), node)

    # -- conditions -----------------------------------------------------

    def visit_If(self, node: ast.If) -> ast.AST:
        self.generic_visit(node)
        # `elif` is represented as an If inside orelse, so recursion already
        # gives each arm its own branch event. A bare `else` needs none: the
        # preceding `if` recorded taken=False, which is the same fact.
        node.test = self._call(
            "branch",
            [
                node.test,
                self._const("if", node),
                self._const(_label(node.test, self._lines), node),
                self._const(getattr(node, "lineno", 0), node),
            ],
            node,
        )
        return node

    def visit_IfExp(self, node: ast.IfExp) -> ast.AST:
        self.generic_visit(node)
        node.test = self._call(
            "branch",
            [
                node.test,
                self._const("ternary", node),
                self._const(_label(node.test, self._lines), node),
                self._const(getattr(node, "lineno", 0), node),
            ],
            node,
        )
        return node

    # -- loops ----------------------------------------------------------

    def _bracket_loop(self, loop: ast.stmt, loop_id: str, kind: str, label: Optional[str]) -> list[ast.stmt]:
        """Wrap a loop in enter/try-finally-exit.

        The ``finally`` is load-bearing: ``return`` from inside a loop, and any
        propagating exception, must still close the loop or the reconstructed
        state keeps it open forever.
        """
        line = getattr(loop, "lineno", 0)
        enter = self._stmt(
            self._call(
                "loop_enter",
                [
                    self._const(loop_id, loop),
                    self._const(kind, loop),
                    self._const(label, loop),
                    self._const(line, loop),
                ],
                loop,
            ),
            loop,
        )
        exit_stmt = self._stmt(
            self._call(
                "loop_exit",
                [self._const(loop_id, loop), self._const(line, loop)],
                loop,
            ),
            loop,
        )
        guarded = ast.Try(
            body=[loop],
            handlers=[],
            orelse=[],
            finalbody=[exit_stmt],
        )
        ast.copy_location(guarded, loop)
        return [enter, guarded]

    def _visit_body(self, statements: list[ast.stmt]) -> list[ast.stmt]:
        out: list[ast.stmt] = []
        for stmt in statements:
            result = self.visit(stmt)
            if isinstance(result, list):
                out.extend(result)
            elif result is not None:
                out.append(result)
        return out

    def _visit_loop_children(self, node: Any) -> None:
        """Visit a loop's parts with the loop in scope only for its body.

        The `else` clause of a `for`/`while` runs after the loop has finished,
        so a `break` inside it belongs to an *enclosing* loop. Visiting it
        under this loop's id would attribute the break to a loop that had
        already exited.
        """
        loop_id = _node_id("L", node)
        self._loop_stack.append(loop_id)
        try:
            node.body = self._visit_body(node.body)
        finally:
            self._loop_stack.pop()
        node.orelse = self._visit_body(node.orelse)

    def visit_While(self, node: ast.While) -> Any:
        loop_id = _node_id("L", node)
        node.test = self.visit(node.test)
        self._visit_loop_children(node)

        label = _label(node.test, self._lines)
        node.test = self._call(
            "loop_test",
            [
                node.test,
                self._const(loop_id, node),
                self._const(getattr(node, "lineno", 0), node),
            ],
            node,
        )
        return self._bracket_loop(node, loop_id, "while", label)

    def visit_For(self, node: ast.For) -> Any:
        loop_id = _node_id("L", node)
        self._loop_stack.append(loop_id)
        try:
            self.generic_visit(node)
        finally:
            self._loop_stack.pop()

        label = _label(node.iter, self._lines)
        target = _label(node.target, self._lines)
        if target and label:
            label = f"{target} in {label}"
        node.iter = self._call(
            "loop_iter",
            [
                node.iter,
                self._const(loop_id, node),
                self._const(getattr(node, "lineno", 0), node),
            ],
            node,
        )
        return self._bracket_loop(node, loop_id, "for", label)

    def visit_Break(self, node: ast.Break) -> Any:
        enclosing = self._loop_stack[-1] if self._loop_stack else None
        event = self._stmt(
            self._call(
                "loop_break",
                [self._const(enclosing, node), self._const(getattr(node, "lineno", 0), node)],
                node,
            ),
            node,
        )
        return [event, node]

    def visit_Continue(self, node: ast.Continue) -> Any:
        enclosing = self._loop_stack[-1] if self._loop_stack else None
        event = self._stmt(
            self._call(
                "loop_continue",
                [self._const(enclosing, node), self._const(getattr(node, "lineno", 0), node)],
                node,
            ),
            node,
        )
        return [event, node]

    # -- nested functions ------------------------------------------------

    def visit_FunctionDef(self, node: ast.FunctionDef) -> Any:
        # Nested defs are left alone: their free variables and call timing make
        # in-place rewriting unsafe, and a partially instrumented nested body
        # would produce loop events with no matching enter.
        self.skipped_nested.append(node.name)
        return node

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> Any:
        self.skipped_nested.append(node.name)
        return node

    def visit_Lambda(self, node: ast.Lambda) -> Any:
        return node


def can_rewrite(fn: Callable[..., Any]) -> tuple[bool, Optional[str]]:
    """Report whether :func:`rewrite_function` would succeed, and why not."""
    try:
        _prepare(fn)
    except RewriteUnsupported as exc:
        return False, str(exc)
    return True, None


def _prepare(fn: Callable[..., Any]) -> tuple[str, ast.Module]:
    if not callable(fn):
        raise RewriteUnsupported("target is not callable")
    if getattr(fn, "__closure__", None):
        raise RewriteUnsupported(
            "function closes over free variables; rewriting would lose its closure cells"
        )
    try:
        lines, first_line = inspect.getsourcelines(fn)
    except (OSError, TypeError) as exc:
        raise RewriteUnsupported(f"source is not retrievable ({exc})") from exc
    raw = "".join(lines)

    source = textwrap.dedent(raw)
    if RUNTIME_NAME in source:
        raise RewriteUnsupported(
            f"source already references the reserved name {RUNTIME_NAME}"
        )
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        raise RewriteUnsupported(f"source does not parse standalone ({exc})") from exc

    if len(tree.body) != 1 or not isinstance(
        tree.body[0], (ast.FunctionDef, ast.AsyncFunctionDef)
    ):
        raise RewriteUnsupported("source did not resolve to a single function definition")
    if isinstance(tree.body[0], ast.AsyncFunctionDef):
        raise RewriteUnsupported("async functions are not instrumented yet")

    # Shift line numbers back onto the real file. Parsing an extracted,
    # dedented snippet numbers it from 1; without this every event — and every
    # settrace frame, since the rewritten code object inherits these numbers —
    # would point at the wrong line of the user's file. Columns stay relative
    # to the dedent, which only affects node ids, and those just need to be
    # unique and stable.
    if first_line > 1:
        ast.increment_lineno(tree, first_line - 1)
    return source, tree


class RewriteResult:
    """A rewritten function plus what the rewrite could not cover."""

    __slots__ = ("function", "emitter", "skipped_nested", "source")

    def __init__(
        self,
        function: Callable[..., Any],
        emitter: ControlFlowEmitter,
        skipped_nested: list[str],
        source: str,
    ) -> None:
        self.function = function
        self.emitter = emitter
        self.skipped_nested = skipped_nested
        self.source = source


def rewrite_function(
    fn: Callable[..., Any],
    trace: Any,
    *,
    instrument_scopes: bool = True,
) -> RewriteResult:
    """Return a control-flow-instrumented copy of ``fn``.

    The copy runs in ``fn``'s own globals plus the injected emitter, so module
    imports and globals keep resolving. Decorators on the original are dropped:
    the caller already holds the decorated object, and re-applying them would
    double-wrap.

    :raises RewriteUnsupported: if the function cannot be safely rewritten.
    """
    source, tree = _prepare(fn)
    node = tree.body[0]
    assert isinstance(node, ast.FunctionDef)
    func_def: ast.FunctionDef = node

    # Drop decorators: `@visualize` is already applied to the object we were
    # handed, and re-running it here would recurse.
    func_def.decorator_list = []

    rewriter = _ControlFlowRewriter(
        source.splitlines(), instrument_scopes=instrument_scopes
    )
    new_body: list[ast.stmt] = []
    for stmt in func_def.body:
        result = rewriter.visit(stmt)
        if isinstance(result, list):
            new_body.extend(result)
        elif result is not None:
            new_body.append(result)
    func_def.body = new_body

    if instrument_scopes:
        scope_id = _node_id("S", func_def)
        line = getattr(func_def, "lineno", 0)
        enter = ast.Expr(
            value=ast.Call(
                func=ast.Attribute(
                    value=ast.Name(id=RUNTIME_NAME, ctx=ast.Load()),
                    attr="scope_enter",
                    ctx=ast.Load(),
                ),
                args=[
                    ast.Constant(value=scope_id),
                    ast.Constant(value="function"),
                    ast.Constant(value=func_def.name),
                    ast.Constant(value=line),
                ],
                keywords=[],
            )
        )
        exit_ = ast.Expr(
            value=ast.Call(
                func=ast.Attribute(
                    value=ast.Name(id=RUNTIME_NAME, ctx=ast.Load()),
                    attr="scope_exit",
                    ctx=ast.Load(),
                ),
                args=[ast.Constant(value=scope_id), ast.Constant(value=line)],
                keywords=[],
            )
        )
        guarded = ast.Try(body=func_def.body, handlers=[], orelse=[], finalbody=[exit_])
        func_def.body = [enter, guarded]

    ast.fix_missing_locations(tree)

    emitter = ControlFlowEmitter(trace)
    # CPython's LOAD_GLOBAL / STORE_GLOBAL use the C dict API and bypass a
    # dict subclass's __getitem__/__setitem__, so a proxy namespace would
    # still hide `global` writes. Exec into the function's real module
    # globals and restore the original binding after the instrumented call.
    declared: Any = getattr(fn, "__globals__", None)
    namespace: dict[str, Any] = declared if isinstance(declared, dict) else {}
    _missing = object()
    previous_runtime = namespace.get(RUNTIME_NAME, _missing)
    previous_fn = namespace.get(func_def.name, _missing)
    namespace[RUNTIME_NAME] = emitter

    filename = getattr(getattr(fn, "__code__", None), "co_filename", "<algoverse-rewrite>")
    try:
        code = compile(tree, filename, "exec")
    except (SyntaxError, ValueError) as exc:  # pragma: no cover - defensive
        raise RewriteUnsupported(f"rewritten source failed to compile ({exc})") from exc

    rewritten: Any = None
    try:
        exec(code, namespace)  # noqa: S102 - compiling the user's own function
        rewritten = namespace.get(func_def.name)
    finally:
        # Put the original module binding back until the wrapper runs.
        if previous_fn is _missing:
            if namespace.get(func_def.name) is not fn:
                namespace.pop(func_def.name, None)
        else:
            namespace[func_def.name] = previous_fn
        # Leave RUNTIME_NAME installed so generators and other delayed
        # execution (the function returns, the caller iterates later) still
        # resolve the emitter. A unique reserved name is rejected in source.
        if rewritten is None or not callable(rewritten):
            if previous_runtime is _missing:
                if namespace.get(RUNTIME_NAME) is emitter:
                    namespace.pop(RUNTIME_NAME, None)
            else:
                namespace[RUNTIME_NAME] = previous_runtime

    if not callable(rewritten):
        raise RewriteUnsupported("rewritten module did not define the expected function")

    # Preserve introspection: callers bind arguments against the signature.
    try:
        rewritten.__doc__ = fn.__doc__
        rewritten.__name__ = fn.__name__
        rewritten.__qualname__ = getattr(fn, "__qualname__", fn.__name__)
        rewritten.__defaults__ = getattr(fn, "__defaults__", None)
        rewritten.__kwdefaults__ = getattr(fn, "__kwdefaults__", None)
    except Exception as exc:  # pragma: no cover - defensive
        _reraise_if_timeout(exc)

    class _RewrittenFunction:
        """Callable that installs the emitter into real globals for the call.

        ``__code__`` is the rewritten function's code object so
        InstrumentationSession.start() traces the user body, not this shell.
        """

        def __init__(self) -> None:
            self.__wrapped__ = rewritten
            self.__code__ = rewritten.__code__
            self.__name__ = rewritten.__name__
            self.__qualname__ = rewritten.__qualname__
            self.__doc__ = rewritten.__doc__
            self.__defaults__ = rewritten.__defaults__
            self.__kwdefaults__ = rewritten.__kwdefaults__
            self.__annotations__ = getattr(rewritten, "__annotations__", {})
            self.__module__ = getattr(rewritten, "__module__", None)  # type: ignore[assignment]  # None for a function without a module name

        def __call__(self, *args: Any, **kwargs: Any) -> Any:
            namespace[RUNTIME_NAME] = emitter
            namespace[func_def.name] = rewritten
            try:
                return rewritten(*args, **kwargs)
            finally:
                if previous_fn is _missing:
                    if namespace.get(func_def.name) is rewritten:
                        namespace.pop(func_def.name, None)
                else:
                    namespace[func_def.name] = previous_fn

        def __repr__(self) -> str:
            return f"<rewritten {rewritten.__name__}>"

    return RewriteResult(_RewrittenFunction(), emitter, rewriter.skipped_nested, source)
