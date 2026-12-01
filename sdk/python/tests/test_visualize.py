"""Tests for @visualize (Milestone 3)."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from algoverse import Trace, TraceError, visualize


class VisualizeDecoratorTests(unittest.TestCase):
    def test_bare_decorator_sorts_and_writes(self) -> None:
        @visualize(write=True, open_player=False)
        def bubble_sort(arr):
            n = len(arr)
            for i in range(n - 1):
                for j in range(n - i - 1):
                    if arr[j] > arr[j + 1]:
                        arr[j], arr[j + 1] = arr[j + 1], arr[j]
            return arr

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "bubble.trace.json"
            with mock.patch.dict(os.environ, {"ALGOVERSE_TRACE_OUT": str(out)}):
                result = bubble_sort([5, 4, 3, 2])

            self.assertEqual(result, [2, 3, 4, 5])
            self.assertTrue(out.is_file())
            self.assertIsNotNone(bubble_sort.last_trace)
            doc = bubble_sort.last_trace.to_dict()
            self.assertEqual(doc["algorithm"], "bubble_sort")
            self.assertEqual(doc["metadata"]["initial"]["array"], [5, 4, 3, 2])
            types = [e["type"] for e in doc["events"]]
            self.assertIn("call", types)
            self.assertIn("return", types)
            # Default path is observation-first: it does not wrap in TraceArray,
            # so it must not invent swap/compare events.
            self.assertNotIn("swap", types)
            self.assertEqual(bubble_sort.last_path, out.resolve())

    def test_write_false_keeps_in_memory_only(self) -> None:
        @visualize(write=False, open_player=False)
        def identity(xs):
            return xs

        result = identity([1, 2])
        self.assertEqual(result, [1, 2])
        self.assertIsNotNone(identity.last_trace)
        self.assertIsNone(identity.last_path)
        self.assertTrue(
            any(e["type"] == "call" for e in identity.last_trace.to_dict()["events"])
        )

    def test_default_write_is_false(self) -> None:
        @visualize(open_player=False)
        def nop(arr):
            return list(arr)

        with tempfile.TemporaryDirectory() as tmp:
            cwd = Path.cwd()
            try:
                os.chdir(tmp)
                nop([1])
            finally:
                os.chdir(cwd)
            self.assertFalse(Path(tmp, "nop.trace.json").exists())
            self.assertIsNone(nop.last_path)

    def test_track_by_name(self) -> None:
        @visualize(write=False, open_player=False, track="nums")
        def scale(factor, nums):
            nums[0] = nums[0] * factor
            return nums

        out = scale(2, [3, 4])
        self.assertEqual(out, [6, 4])
        self.assertEqual(
            scale.last_trace.metadata["initial"]["array"],
            [3, 4],
        )

    def test_missing_list_is_still_traceable(self) -> None:
        @visualize(write=False, open_player=False)
        def add(a, b):
            return a + b

        self.assertEqual(add(1, 2), 3)
        self.assertIsNotNone(add.last_trace)
        doc = add.last_trace.to_dict()
        self.assertEqual(doc["version"], "0.3")
        types = [e["type"] for e in doc["events"]]
        self.assertIn("call", types)
        self.assertIn("return", types)

    def test_exception_restores_and_does_not_write(self) -> None:
        @visualize(write=True, open_player=False)
        def boom(arr):
            arr[0] = 9
            raise RuntimeError("fail")

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "boom.trace.json"
            with mock.patch.dict(os.environ, {"ALGOVERSE_TRACE_OUT": str(out)}):
                with self.assertRaises(RuntimeError):
                    boom([1, 2])
            self.assertFalse(out.exists())
            self.assertIsNotNone(boom.last_trace)
            self.assertIsNone(boom.last_path)
            doc = boom.last_trace.to_dict()
            kinds = [e["data"]["kind"] for e in doc["events"] if e["type"] == "error"]
            self.assertIn("runtime_error", kinds)
            self.assertEqual(doc["outcome"]["status"], "runtime_error")

    def test_open_player_invokes_viewer(self) -> None:
        @visualize(write=False, open_player=True)
        def nop(arr):
            return list(arr)

        with mock.patch.dict(
            os.environ,
            {"ALGOVERSE_NO_PLAYER": "", "ALGOVERSE_OPEN_PLAYER": ""},
        ):
            with mock.patch(
                "algoverse.viewer.try_open_viewer",
                return_value=True,
            ) as launch:
                nop([1])
            launch.assert_called_once()
        self.assertIsNotNone(nop.last_player_url)

    def test_no_player_env_skips_viewer(self) -> None:
        @visualize(write=False, open_player=True)
        def nop(arr):
            return list(arr)

        with mock.patch.dict(os.environ, {"ALGOVERSE_NO_PLAYER": "1"}):
            with mock.patch(
                "algoverse.viewer.try_open_viewer",
                return_value=True,
            ) as launch:
                nop([1])
            launch.assert_not_called()

    def test_manual_trace_still_works(self) -> None:
        tr = Trace(algorithm="manual", metadata={"initial": {"array": [1]}})
        tr.assign("x", 1)
        self.assertEqual(len(tr.to_dict()["events"]), 1)

    def test_algorithm_override(self) -> None:
        @visualize(write=False, open_player=False, algorithm="custom_id")
        def sort_me(a):
            return a

        sort_me([2, 1])
        self.assertEqual(sort_me.last_trace.algorithm, "custom_id")

    def test_default_records_execution_not_a_story_profile(self) -> None:
        @visualize(write=False, open_player=False)
        def bubble_sort(arr):
            n = len(arr)
            for i in range(n - 1):
                for j in range(n - i - 1):
                    if arr[j] > arr[j + 1]:
                        arr[j], arr[j + 1] = arr[j + 1], arr[j]
            return arr

        bubble_sort([5, 4, 3, 2])
        doc = bubble_sort.last_trace.to_dict()
        types = [e["type"] for e in doc["events"]]
        self.assertNotIn("line", types)
        self.assertIn("call", types)
        self.assertIn("return", types)
        # Observation-first default: no invented structure events, no story rewrite.
        self.assertNotIn("compare", types)
        self.assertNotIn("swap", types)
        self.assertNotIn("story", doc.get("metadata") or {})
        self.assertIn(types[0], ("program.start", "call", "scope.enter"))
        self.assertIn(types[-1], ("program.end", "return", "scope.exit"))

    def test_story_auto_is_opt_in(self) -> None:
        @visualize(write=False, open_player=False, story="auto", control_flow=False)
        def bubble_sort(arr):
            n = len(arr)
            for i in range(n - 1):
                for j in range(n - i - 1):
                    if arr[j] > arr[j + 1]:
                        arr[j], arr[j + 1] = arr[j + 1], arr[j]
            return arr

        bubble_sort([5, 4, 3, 2])
        doc = bubble_sort.last_trace.to_dict()
        self.assertEqual(doc["metadata"]["story"]["profile"], "bubble")

    def test_story_off_skips_narrative_rewrite(self) -> None:
        @visualize(write=False, open_player=False, story="off")
        def bubble_sort(arr):
            if arr[0] > arr[1]:
                arr[0], arr[1] = arr[1], arr[0]
            return arr

        bubble_sort([2, 1])
        doc = bubble_sort.last_trace.to_dict()
        self.assertNotIn("story", doc["metadata"])


if __name__ == "__main__":
    unittest.main()
