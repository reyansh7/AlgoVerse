"""Semantic emit + in-process timeout / structured errors.

These tests cover the public SDK surface, not a sandbox. Timeout is a
settrace deadline; filesystem, network, and subprocess isolation are not
claimed here.
"""

from __future__ import annotations

import os
import unittest

from algoverse import InstrumentationSession, TraceError, emit, visualize


class EmitTests(unittest.TestCase):
    def test_emit_without_active_trace_raises(self) -> None:
        with self.assertRaises(TraceError):
            emit("visit", targets=[0])

    def test_emit_inside_visualize_records_a_semantic_event(self) -> None:
        @visualize(write=False, open_player=False)
        def marked(arr):
            emit("visit", targets=[0], note="look at the first slot")
            arr[0] = 9
            return arr

        marked([1, 2])
        events = marked.last_trace.to_dict()["events"]
        semantic = [e for e in events if e["type"] == "semantic"]
        self.assertEqual(len(semantic), 1)
        self.assertEqual(semantic[0]["data"]["op"], "visit")
        self.assertEqual(semantic[0]["data"]["targets"], [0])
        self.assertEqual(semantic[0]["data"]["note"], "look at the first slot")

    def test_unknown_ops_are_valid_labels(self) -> None:
        @visualize(write=False, open_player=False)
        def tagged(arr):
            emit("relax", targets=["u", "v"], values=[3])
            return arr

        tagged([0])
        semantic = [
            e for e in tagged.last_trace.to_dict()["events"] if e["type"] == "semantic"
        ]
        self.assertEqual(semantic[0]["data"]["op"], "relax")
        self.assertEqual(semantic[0]["data"]["values"], [3])


class SafetyTests(unittest.TestCase):
    @unittest.skipUnless(
        os.environ.get("ALGOVERSE_RUN_TIMEOUT_REPRO") == "1",
        "KNOWN BUG (M1 baseline): can hang forever. A TimeoutError raised by the "
        "settrace hook inside the tracer's own try/except is swallowed and CPython "
        "drops the hook (12/30 standalone runs escaped on the M1 laptop). Bounded "
        "repro: tests_gate/test_observation_honesty.py::"
        "test_timeout_is_never_silently_swallowed. Set ALGOVERSE_RUN_TIMEOUT_REPRO=1 "
        "to run it anyway.",
    )
    def test_timeout_aborts_and_records_an_error(self) -> None:
        def spin() -> None:
            while True:
                pass

        session = InstrumentationSession(
            algorithm="spin",
            metadata={"initial": {"array": [0]}},
            compact=True,
            control_flow=True,
            timeout=0.2,
        )
        with self.assertRaises(TimeoutError):
            session.run(spin)
        doc = session.trace.to_dict()
        kinds = [e["data"]["kind"] for e in doc["events"] if e["type"] == "error"]
        self.assertIn("timeout", kinds)
        self.assertEqual(doc["outcome"]["status"], "timeout")

    def test_runtime_error_is_structured_on_the_session(self) -> None:
        def boom() -> None:
            raise ValueError("nope")

        session = InstrumentationSession(
            algorithm="boom",
            metadata={"initial": {"array": [1]}},
            compact=True,
        )
        with self.assertRaises(ValueError):
            session.run(boom)
        doc = session.trace.to_dict()
        errors = [e for e in doc["events"] if e["type"] == "error"]
        self.assertEqual(errors[0]["data"]["kind"], "runtime_error")
        self.assertEqual(errors[0]["data"]["name"], "ValueError")
        self.assertEqual(doc["outcome"]["status"], "runtime_error")


if __name__ == "__main__":
    unittest.main()
