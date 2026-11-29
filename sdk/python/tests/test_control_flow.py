"""AST control-flow instrumentation (Trace IR v0.3).

The programs here are deliberately ordinary Python, not algorithm showcases.
What is asserted is that the *observed* control flow is recorded: which branch
was taken, how many iterations actually ran, that a break happened. None of
these assertions may depend on the function's name.
"""

from __future__ import annotations

import unittest
from typing import Any, Optional

from algoverse import InstrumentationSession, Trace
from algoverse.instrument.rewrite import (
    RewriteUnsupported,
    can_rewrite,
    rewrite_function,
)


def factorial(n: int) -> int:
    """Module-level so the recursive name resolves through globals.

    A recursive function defined *inside* another function closes over its own
    name, which the rewriter refuses; see
    :meth:`GracefulDegradationTests.test_locally_defined_recursion_degrades`.
    """
    if n <= 1:
        return 1
    return n * factorial(n - 1)


def _run(fn, *args, **kwargs) -> tuple[Any, Trace, InstrumentationSession]:
    session = InstrumentationSession(
        algorithm="anonymous",
        metadata={"initial": {"array": [0]}},
        compact=True,
        control_flow=True,
    )
    result = session.run(fn, *args, **kwargs)
    return result, session.trace, session


def _events(trace: Trace, type_: str) -> list[dict[str, Any]]:
    return [e for e in trace.to_dict()["events"] if e["type"] == type_]


def _types(trace: Trace) -> list[str]:
    return [e["type"] for e in trace.to_dict()["events"]]


class BranchTests(unittest.TestCase):
    def test_records_the_arm_actually_taken(self) -> None:
        def f(x: int) -> int:
            if x > 5:
                x += 2
            else:
                x -= 2
            return x

        result, trace, _ = _run(f, 10)
        self.assertEqual(result, 12)
        branches = _events(trace, "branch")
        self.assertEqual(len(branches), 1)
        self.assertTrue(branches[0]["data"]["taken"])
        self.assertEqual(branches[0]["data"]["kind"], "if")

    def test_records_a_false_condition(self) -> None:
        def f(x: int) -> int:
            if x > 5:
                x += 2
            else:
                x -= 2
            return x

        result, trace, _ = _run(f, 1)
        self.assertEqual(result, -1)
        branches = _events(trace, "branch")
        self.assertEqual(len(branches), 1)
        self.assertFalse(branches[0]["data"]["taken"])

    def test_elif_chain_yields_one_branch_per_tested_arm(self) -> None:
        def grade(score: int) -> str:
            if score >= 90:
                return "a"
            elif score >= 80:
                return "b"
            else:
                return "c"

        result, trace, _ = _run(grade, 85)
        self.assertEqual(result, "b")
        taken = [e["data"]["taken"] for e in _events(trace, "branch")]
        # The first test failed, the second succeeded; the bare `else` is not
        # a condition and must not invent a third event.
        self.assertEqual(taken, [False, True])

    def test_branch_label_is_the_source_condition(self) -> None:
        def f(x: int) -> bool:
            if x % 2 == 0:
                return True
            return False

        _, trace, _ = _run(f, 4)
        self.assertEqual(_events(trace, "branch")[0]["data"]["label"], "x % 2 == 0")

    def test_branch_carries_a_source_line(self) -> None:
        def f(x: int) -> int:
            if x:
                return 1
            return 0

        _, trace, _ = _run(f, 1)
        self.assertIsInstance(_events(trace, "branch")[0].get("line"), int)

    def test_lines_point_into_the_original_file_not_the_snippet(self) -> None:
        """Rewriting parses an extracted snippet; the numbers must be shifted back."""

        def f(x: int) -> int:
            if x:  # the line this test resolves at runtime
                return 1
            return 0

        expected = f.__code__.co_firstlineno + 1
        _, trace, _ = _run(f, 1)
        self.assertEqual(_events(trace, "branch")[0]["line"], expected)

    def test_loop_lines_point_into_the_original_file(self) -> None:
        def f() -> None:
            for _ in range(2):
                pass

        expected = f.__code__.co_firstlineno + 1
        _, trace, _ = _run(f)
        self.assertEqual(_events(trace, "loop.enter")[0]["line"], expected)

    def test_condition_value_is_passed_through_unchanged(self) -> None:
        """Instrumentation must not coerce the tested value."""

        seen: list[Any] = []

        class Truthy:
            def __bool__(self) -> bool:
                seen.append("asked")
                return True

        def f(obj: Any) -> str:
            if obj:
                return "yes"
            return "no"

        result, trace, _ = _run(f, Truthy())
        self.assertEqual(result, "yes")
        self.assertTrue(_events(trace, "branch")[0]["data"]["taken"])


class LoopTests(unittest.TestCase):
    def test_for_loop_reports_every_iteration_in_order(self) -> None:
        def f(n: int) -> int:
            total = 0
            for i in range(n):
                total += i
            return total

        result, trace, _ = _run(f, 4)
        self.assertEqual(result, 6)
        iterations = _events(trace, "loop.iteration")
        self.assertEqual([e["data"]["n"] for e in iterations], [0, 1, 2, 3])
        self.assertEqual([e["data"]["value"] for e in iterations], [0, 1, 2, 3])

    def test_loop_exit_reports_the_count_that_actually_ran(self) -> None:
        def f(n: int) -> None:
            for _ in range(n):
                pass

        _, trace, _ = _run(f, 3)
        exits = _events(trace, "loop.exit")
        self.assertEqual(len(exits), 1)
        self.assertEqual(exits[0]["data"]["iterations"], 3)

    def test_loop_that_never_runs_still_brackets(self) -> None:
        def f() -> None:
            for _ in []:
                pass

        _, trace, _ = _run(f)
        self.assertEqual(len(_events(trace, "loop.enter")), 1)
        self.assertEqual(len(_events(trace, "loop.iteration")), 0)
        self.assertEqual(_events(trace, "loop.exit")[0]["data"]["iterations"], 0)

    def test_while_loop_emits_one_iteration_per_executed_body(self) -> None:
        def f(n: int) -> int:
            i = 0
            while i < n:
                i += 1
            return i

        result, trace, _ = _run(f, 3)
        self.assertEqual(result, 3)
        # Four tests run, but only three bodies: the final false test must not
        # be counted as an iteration.
        self.assertEqual(len(_events(trace, "loop.iteration")), 3)
        self.assertEqual(_events(trace, "loop.exit")[0]["data"]["iterations"], 3)

    def test_nested_loops_nest_rather_than_interleave(self) -> None:
        def f() -> None:
            for _ in range(2):
                for _ in range(2):
                    pass

        _, trace, _ = _run(f)
        seq = [t for t in _types(trace) if t.startswith("loop.")]
        self.assertEqual(seq.count("loop.enter"), 3)  # outer once, inner twice
        self.assertEqual(seq.count("loop.exit"), 3)
        self.assertEqual(seq[0], "loop.enter")
        self.assertEqual(seq[-1], "loop.exit")

    def test_inner_and_outer_loops_have_distinct_ids(self) -> None:
        def f() -> None:
            for _ in range(2):
                for _ in range(2):
                    pass

        _, trace, _ = _run(f)
        ids = {e["data"]["id"] for e in _events(trace, "loop.enter")}
        self.assertEqual(len(ids), 2)

    def test_break_is_recorded_and_closes_the_loop(self) -> None:
        def f(items: list[int], target: int) -> int:
            found = -1
            for i, value in enumerate(items):
                if value == target:
                    found = i
                    break
            return found

        result, trace, _ = _run(f, [4, 7, 9], 7)
        self.assertEqual(result, 1)
        self.assertEqual(len(_events(trace, "break")), 1)
        exits = _events(trace, "loop.exit")
        self.assertEqual(len(exits), 1)
        self.assertEqual(exits[0]["data"]["iterations"], 2)

    def test_continue_is_recorded(self) -> None:
        def f(n: int) -> int:
            total = 0
            for i in range(n):
                if i % 2:
                    continue
                total += i
            return total

        result, trace, _ = _run(f, 5)
        self.assertEqual(result, 6)
        self.assertEqual(len(_events(trace, "continue")), 2)

    def test_break_names_its_enclosing_loop(self) -> None:
        def f() -> None:
            for _ in range(3):
                for _ in range(3):
                    break

        _, trace, _ = _run(f)
        inner_ids = {
            e["data"]["id"]
            for e in _events(trace, "loop.enter")
            if e["data"].get("kind") == "for"
        }
        for event in _events(trace, "break"):
            self.assertIn(event["data"]["loopId"], inner_ids)

    def test_return_inside_a_loop_still_closes_it(self) -> None:
        """Without a finally, an early return would leave the loop open."""

        def f(items: list[int]) -> int:
            for value in items:
                if value > 1:
                    return value
            return -1

        result, trace, _ = _run(f, [1, 5, 9])
        self.assertEqual(result, 5)
        types = _types(trace)
        self.assertEqual(types.count("loop.enter"), types.count("loop.exit"))

    def test_exception_propagating_through_a_loop_still_closes_it(self) -> None:
        def f() -> None:
            for i in range(5):
                if i == 2:
                    raise ValueError("boom")

        session = InstrumentationSession(
            algorithm="anonymous",
            metadata={"initial": {"array": [0]}},
            compact=True,
            control_flow=True,
        )
        with self.assertRaises(ValueError):
            session.run(f)
        types = _types(session.trace)
        self.assertEqual(types.count("loop.enter"), types.count("loop.exit"))

    def test_loop_is_not_drained_ahead_of_the_body(self) -> None:
        """A generator source must stay lazy under instrumentation."""

        pulled: list[int] = []

        def source():
            for i in range(100):
                pulled.append(i)
                yield i

        def f(gen) -> int:
            for value in gen:
                if value == 2:
                    return value
            return -1

        result, _, _ = _run(f, source())
        self.assertEqual(result, 2)
        self.assertEqual(pulled, [0, 1, 2])


class ScopeTests(unittest.TestCase):
    def test_function_body_is_bracketed_by_scope_events(self) -> None:
        def f() -> int:
            return 1

        _, trace, _ = _run(f)
        types = _types(trace)
        self.assertIn("scope.enter", types)
        self.assertIn("scope.exit", types)
        self.assertLess(types.index("scope.enter"), types.index("scope.exit"))

    def test_scope_closes_even_when_the_function_raises(self) -> None:
        def f() -> None:
            raise RuntimeError("boom")

        session = InstrumentationSession(
            algorithm="anonymous",
            metadata={"initial": {"array": [0]}},
            compact=True,
            control_flow=True,
        )
        with self.assertRaises(RuntimeError):
            session.run(f)
        types = _types(session.trace)
        self.assertEqual(types.count("scope.enter"), types.count("scope.exit"))


class DeterminismTests(unittest.TestCase):
    def test_two_runs_of_the_same_program_produce_identical_events(self) -> None:
        def f(n: int) -> int:
            total = 0
            for i in range(n):
                if i % 2 == 0:
                    total += i
            return total

        _, first, _ = _run(f, 6)
        _, second, _ = _run(f, 6)
        self.assertEqual(first.to_dict()["events"], second.to_dict()["events"])

    def test_loop_ids_are_stable_across_runs(self) -> None:
        def f() -> None:
            for _ in range(1):
                pass

        _, first, _ = _run(f)
        _, second, _ = _run(f)
        self.assertEqual(
            [e["data"]["id"] for e in _events(first, "loop.enter")],
            [e["data"]["id"] for e in _events(second, "loop.enter")],
        )


class SemanticsPreservedTests(unittest.TestCase):
    """Rewriting must not change what the program computes."""

    def test_recursion_stays_instrumented_through_every_level(self) -> None:
        result, trace, session = _run(factorial, 5)
        self.assertEqual(result, 120)
        self.assertTrue(session.control_flow.applied)
        # Five calls, five conditions: the recursive call resolves to the
        # rewritten copy, so depth does not silently drop instrumentation.
        taken = [e["data"]["taken"] for e in _events(trace, "branch")]
        self.assertEqual(taken, [False, False, False, False, True])

    def test_recursion_scopes_are_balanced(self) -> None:
        _, trace, _ = _run(factorial, 4)
        types = _types(trace)
        self.assertEqual(types.count("scope.enter"), 4)
        self.assertEqual(types.count("scope.enter"), types.count("scope.exit"))

    def test_try_except(self) -> None:
        def f(x: int) -> str:
            try:
                if x == 0:
                    raise ValueError("zero")
                return "ok"
            except ValueError:
                return "caught"

        self.assertEqual(_run(f, 0)[0], "caught")
        self.assertEqual(_run(f, 1)[0], "ok")

    def test_ternary(self) -> None:
        def f(x: int) -> str:
            return "big" if x > 10 else "small"

        result, trace, _ = _run(f, 20)
        self.assertEqual(result, "big")
        kinds = [e["data"].get("kind") for e in _events(trace, "branch")]
        self.assertIn("ternary", kinds)

    def test_aliasing_is_untouched(self) -> None:
        def f() -> tuple[list[int], list[int]]:
            a = [1, 2]
            b = a
            b[0] = 99
            return a, b

        (a, b), _, _ = _run(f)
        self.assertIs(a, b)
        self.assertEqual(a, [99, 2])

    def test_default_arguments_survive(self) -> None:
        def f(x: int, step: int = 3) -> int:
            return x + step

        self.assertEqual(_run(f, 1)[0], 4)
        self.assertEqual(_run(f, 1, 10)[0], 11)

    def test_keyword_arguments_survive(self) -> None:
        def f(x: int, *, step: int) -> int:
            return x + step

        self.assertEqual(_run(f, 1, step=5)[0], 6)

    def test_matrix_traversal(self) -> None:
        def f(grid: list[list[int]]) -> int:
            total = 0
            for row in grid:
                for cell in row:
                    total += cell
            return total

        result, trace, _ = _run(f, [[1, 2], [3, 4]])
        self.assertEqual(result, 10)
        self.assertEqual(len(_events(trace, "loop.iteration")), 2 + 4)


class GracefulDegradationTests(unittest.TestCase):
    """A rewrite we cannot do must be reported, never faked."""

    def test_closure_is_refused_with_a_reason(self) -> None:
        def outer():
            captured = 5

            def inner() -> int:
                if captured > 1:
                    return captured
                return 0

            return inner

        fn = outer()
        ok, reason = can_rewrite(fn)
        self.assertFalse(ok)
        self.assertIn("closure", reason or "")

    def test_session_falls_back_and_says_why(self) -> None:
        def outer():
            captured = 5

            def inner() -> int:
                if captured > 1:
                    return captured
                return 0

            return inner

        fn = outer()
        result, trace, session = _run(fn)
        self.assertEqual(result, 5)
        self.assertTrue(session.control_flow.requested)
        self.assertFalse(session.control_flow.applied)
        self.assertTrue(session.control_flow.reason)
        # The important half: no fabricated control flow.
        self.assertEqual(_events(trace, "branch"), [])

    def test_locally_defined_recursion_degrades(self) -> None:
        """A function that closes over its own name cannot be rewritten."""

        def make():
            def fact(n: int) -> int:
                if n <= 1:
                    return 1
                return n * fact(n - 1)

            return fact

        result, trace, session = _run(make(), 5)
        self.assertEqual(result, 120)
        self.assertFalse(session.control_flow.applied)
        self.assertEqual(_events(trace, "branch"), [])

    def test_source_without_a_definition_is_refused(self) -> None:
        fn = eval("lambda x: x + 1")  # noqa: S307 - deliberate, no source on disk
        ok, reason = can_rewrite(fn)
        self.assertFalse(ok)
        self.assertTrue(reason)

    def test_reserved_name_in_user_source_is_refused(self) -> None:
        namespace: dict[str, Any] = {}
        src = "def f():\n    __algoverse_cf__ = 1\n    return __algoverse_cf__\n"
        # Written to a real temp module so inspect.getsource can find it.
        import tempfile
        import os
        import importlib.util

        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "mod_reserved.py")
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(src)
            spec = importlib.util.spec_from_file_location("mod_reserved", path)
            assert spec and spec.loader
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            ok, reason = can_rewrite(module.f)
        self.assertFalse(ok)
        self.assertIn("reserved", (reason or "").lower())

    def test_nested_functions_are_reported_as_skipped(self) -> None:
        def f() -> int:
            def helper(n: int) -> int:
                if n > 0:
                    return n
                return 0

            return helper(3)

        trace = Trace("anonymous", metadata={"initial": {"array": [0]}})
        result = rewrite_function(f, trace)
        self.assertEqual(result.skipped_nested, ["helper"])

    def test_control_flow_off_by_default_leaves_traces_unchanged(self) -> None:
        def f(x: int) -> int:
            if x > 0:
                return x
            return -x

        session = InstrumentationSession(
            algorithm="anonymous",
            metadata={"initial": {"array": [0]}},
            compact=True,
        )
        session.run(f, 3)
        self.assertFalse(session.control_flow.requested)
        self.assertNotIn("branch", _types(session.trace))
        self.assertEqual(session.trace.to_dict()["version"], "0.1")


class VersionTests(unittest.TestCase):
    def test_control_flow_events_raise_the_declared_version(self) -> None:
        def f(x: int) -> int:
            if x:
                return 1
            return 0

        _, trace, _ = _run(f, 1)
        self.assertEqual(trace.to_dict()["version"], "0.3")

    def test_version_never_moves_back_down(self) -> None:
        trace = Trace("anonymous", metadata={"initial": {"array": [1]}})
        trace.branch(True, kind="if")
        self.assertEqual(trace.version, "0.3")
        trace.compare(0, 1)
        self.assertEqual(trace.version, "0.3")

    def test_scalar_only_program_needs_no_structure_bootstrap(self) -> None:
        trace = Trace("anonymous", metadata={"initial": {}}, version="0.3")
        trace.branch(True, kind="if")
        doc = trace.to_dict()
        self.assertEqual(doc["version"], "0.3")
        self.assertEqual(doc["metadata"]["initial"], {})


if __name__ == "__main__":
    unittest.main()
