"""Systemic producer regressions: orphan probes + thin-trace detection."""

from __future__ import annotations

import os
import unittest

os.environ.setdefault("ALGOVERSE_NO_PLAYER", "1")

from algoverse import visualize
from algoverse.story import apply_story, resolve_profile


class OrphanProbeTests(unittest.TestCase):
    def test_scalar_compare_emits_probe_highlight(self) -> None:
        """arr[j] > key must not vanish — orphan single-index reads become probes."""

        @visualize(open_player=False, story="off", wrap=True, highlight_reads=True)
        def insertion_step(arr):
            key = arr[1]
            j = 0
            if arr[j] > key:
                arr[j + 1] = arr[j]
            return arr

        insertion_step([3, 1])
        types = [e["type"] for e in insertion_step.last_trace.to_dict()["events"]]
        self.assertIn("highlight", types)
        self.assertGreater(len(types), 2)

    def test_quiet_iteration_is_flagged_thin(self) -> None:
        @visualize(open_player=False)
        def fold(nums):
            s = 0
            for x in nums:
                s += x
            return s

        fold([1, 2, 3])
        doc = fold.last_trace.to_dict()
        quality = (doc.get("metadata") or {}).get("traceQuality") or {}
        self.assertTrue(quality.get("thin"))


class GenericBoundsTests(unittest.TestCase):
    def test_generic_keeps_mid_assigns(self) -> None:
        @visualize(open_player=False, story="off")
        def probe(arr):
            mid = len(arr) // 2
            _ = arr[mid]
            return mid

        probe([1, 2, 3, 4])
        tr = probe.last_trace
        apply_story(tr, profile="generic")
        names = [
            (e.get("data") or {}).get("name")
            for e in tr.to_dict()["events"]
            if e.get("type") == "assign"
        ]
        self.assertIn("mid", names)
        self.assertEqual(resolve_profile("heap_sort_extract"), "heap")
        self.assertEqual(resolve_profile("mystery_fold"), "generic")


if __name__ == "__main__":
    unittest.main()
