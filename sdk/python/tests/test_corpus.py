"""
The algorithm-agnostic acceptance test.

Every program in the corpus goes through the *same* session, with the same
settings, and is asserted against the same invariants. There is no lookup
table, no per-program expectation of which events should appear, and no
mention of any algorithm's name in the assertions.

If this file ever grows an ``if program.name == ...``, the architecture has
regressed and the test has stopped proving anything.
"""

from __future__ import annotations

import json
import unittest
from typing import Any

from algoverse import InstrumentationSession
from algoverse.corpus import Program, programs


def _run(program: Program) -> tuple[Any, InstrumentationSession]:
    session = InstrumentationSession(
        algorithm=program.name,
        metadata={"initial": dict(program.initial)},
        compact=True,
        control_flow=True,
    )
    result = session.run(program.fn, *program.args)
    return result, session


class CorpusTests(unittest.TestCase):
    def test_every_program_computes_the_same_answer_under_instrumentation(self) -> None:
        for program in programs():
            with self.subTest(program.name):
                expected = program.fn(*program.args)
                observed, _ = _run(program)
                self.assertEqual(observed, expected)
                self.assertEqual(observed, program.expect)

    def test_every_program_produces_a_non_empty_trace(self) -> None:
        for program in programs():
            with self.subTest(program.name):
                _, session = _run(program)
                self.assertGreater(len(session.trace.to_dict()["events"]), 0)

    def test_every_trace_is_json_serializable(self) -> None:
        for program in programs():
            with self.subTest(program.name):
                _, session = _run(program)
                json.dumps(session.trace.to_dict())

    def test_every_event_is_ordered_and_typed(self) -> None:
        for program in programs():
            with self.subTest(program.name):
                _, session = _run(program)
                events = session.trace.to_dict()["events"]
                stamps = [e["timestamp"] for e in events]
                self.assertEqual(stamps, sorted(stamps))
                self.assertEqual(len(set(stamps)), len(stamps))
                for event in events:
                    self.assertIsInstance(event["type"], str)
                    self.assertTrue(event["type"])

    def test_control_flow_applies_to_every_program(self) -> None:
        """No corpus entry may quietly fall back to the settrace-only path."""
        for program in programs():
            with self.subTest(program.name):
                _, session = _run(program)
                self.assertTrue(
                    session.control_flow.applied,
                    f"rewrite declined: {session.control_flow.reason}",
                )

    def test_loop_and_scope_brackets_are_balanced(self) -> None:
        for program in programs():
            with self.subTest(program.name):
                _, session = _run(program)
                types = [e["type"] for e in session.trace.to_dict()["events"]]
                self.assertEqual(types.count("loop.enter"), types.count("loop.exit"))
                self.assertEqual(types.count("scope.enter"), types.count("scope.exit"))

    def test_every_run_is_deterministic(self) -> None:
        for program in programs():
            with self.subTest(program.name):
                _, first = _run(program)
                _, second = _run(program)
                self.assertEqual(
                    first.trace.to_dict()["events"],
                    second.trace.to_dict()["events"],
                )

    def test_traces_stay_within_a_sane_event_budget(self) -> None:
        """Instrumentation that is too eager makes traces unusable.

        These are tiny inputs; anything in the thousands means expression-level
        noise has crept in.
        """
        for program in programs():
            with self.subTest(program.name):
                _, session = _run(program)
                count = len(session.trace.to_dict()["events"])
                self.assertLess(count, 1000, f"{program.name} emitted {count} events")

    def test_source_lines_are_present_on_control_flow_events(self) -> None:
        control_flow = {
            "branch",
            "loop.enter",
            "loop.iteration",
            "loop.exit",
            "break",
            "continue",
            "scope.enter",
            "scope.exit",
        }
        for program in programs():
            with self.subTest(program.name):
                _, session = _run(program)
                for event in session.trace.to_dict()["events"]:
                    if event["type"] in control_flow:
                        self.assertIsInstance(
                            event.get("line"), int, f"{event['type']} lost its line"
                        )


if __name__ == "__main__":
    unittest.main()
