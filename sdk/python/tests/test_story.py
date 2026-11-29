"""Tests for the Algorithm Story layer."""

from __future__ import annotations

import unittest

from algoverse import Trace, apply_story, validate_story, visualize
from algoverse.story import resolve_profile


class StoryLayerTests(unittest.TestCase):
    def test_resolve_profile(self) -> None:
        self.assertEqual(resolve_profile("bubble_sort"), "bubble")
        self.assertEqual(resolve_profile("selectionSort"), "selection")
        self.assertEqual(resolve_profile("insertion_sort"), "insertion")
        self.assertEqual(resolve_profile("merge_sort"), "merge")
        self.assertEqual(resolve_profile("quick_sort"), "quick")
        self.assertEqual(resolve_profile("bfs"), "bfs")
        self.assertEqual(resolve_profile("dfs"), "dfs")
        self.assertEqual(resolve_profile("dijkstra"), "dijkstra")
        self.assertEqual(resolve_profile("heap_sort_extract"), "heap")
        self.assertEqual(resolve_profile("binary_search"), "binary_search")
        self.assertEqual(resolve_profile("mystery"), "generic")

    def test_bubble_story_adds_pass_locks_and_why(self) -> None:
        tr = Trace(
            algorithm="bubble_sort",
            metadata={"initial": {"array": [3, 1, 2]}},
        )
        tr.call("bubble_sort")
        tr.compare(0, 1, values=[3, 1])
        tr.swap(0, 1)
        tr.compare(1, 2, values=[3, 2])
        tr.swap(1, 2)
        tr.compare(0, 1, values=[1, 2])
        tr.return_("bubble_sort", value=[1, 2, 3])

        report = apply_story(tr, profile="bubble")
        self.assertTrue(report.ok, report.errors)
        types = [e["type"] for e in tr.to_dict()["events"]]
        self.assertIn("highlight", types)
        descs = [e.get("description", "") for e in tr.to_dict()["events"]]
        self.assertTrue(any("Pass" in d for d in descs))
        self.assertTrue(
            any("locked" in d.lower() or "finalized" in d.lower() for d in descs)
        )

    def test_selection_narration_candidate_vs_current_best(self) -> None:
        """TraceArray read order: candidate first, current minimum second."""
        tr = Trace(
            algorithm="selection_sort",
            metadata={"initial": {"array": [5, 4, 3, 2]}},
        )
        tr.call("selection_sort")
        # First real compare of pass 1: arr[1]=4 vs arr[0]=5
        tr.compare(1, 0, values=[4, 5])
        tr.compare(2, 1, values=[3, 4])
        tr.compare(3, 2, values=[2, 3])
        # Swap-unpack noise (must be dropped by the story)
        tr.compare(3, 0, values=[2, 5])
        tr.swap(0, 3)
        tr.return_("selection_sort", value=[2, 4, 3, 5])

        report = apply_story(tr, profile="selection")
        self.assertTrue(report.ok, report.errors)
        events = tr.to_dict()["events"]
        compares = [e for e in events if e["type"] == "compare"]
        self.assertGreaterEqual(len(compares), 1)
        first = compares[0]
        desc = first["description"]
        self.assertIn("candidate [1]=4", desc)
        self.assertIn("current best [0]=5", desc)
        self.assertNotIn("candidate [0]=5", desc)
        # Unpack compare must not remain
        self.assertFalse(
            any(
                e["type"] == "compare"
                and e["data"].get("i") == 3
                and e["data"].get("j") == 0
                for e in events
            )
        )
        kinds = first["data"].get("kinds") or {}
        # Candidate is orange; current minimum is gold (wins over placement blue when shared).
        self.assertEqual(kinds.get("1"), "comparing")
        self.assertEqual(kinds.get("0"), "minimum")

    def test_selection_swap_captures_minimum_value_before_swap(self) -> None:
        tr = Trace(
            algorithm="selection_sort",
            metadata={"initial": {"array": [5, 4, 3, 2]}},
        )
        tr.call("selection_sort")
        tr.compare(1, 0, values=[4, 5])
        tr.compare(2, 1, values=[3, 4])
        tr.compare(3, 2, values=[2, 3])
        tr.swap(0, 3)
        tr.return_("selection_sort", value=[2, 4, 3, 5])

        report = apply_story(tr, profile="selection")
        self.assertTrue(report.ok, report.errors)
        swaps = [e for e in tr.to_dict()["events"] if e["type"] == "swap"]
        self.assertEqual(len(swaps), 1)
        desc = swaps[0]["description"]
        self.assertIn("value is 2", desc)
        self.assertIn("[3]", desc)
        self.assertIn("[0]", desc)
        # Must not claim the displaced value (5) was moved into the prefix as the min.
        self.assertNotIn("value is 5", desc)

    def test_selection_live_visualize_semantics(self) -> None:
        @visualize(open_player=False, write=False, story="auto", control_flow=False)
        def selection_sort(arr):
            n = len(arr)
            for i in range(n):
                m = i
                for j in range(i + 1, n):
                    if arr[j] < arr[m]:
                        m = j
                if m != i:
                    arr[i], arr[m] = arr[m], arr[i]
            return arr

        selection_sort([5, 4, 3, 2])
        tr = selection_sort.last_trace
        assert tr is not None
        events = tr.to_dict()["events"]
        compares = [e for e in events if e["type"] == "compare"]
        self.assertTrue(compares)
        self.assertIn("candidate [1]=4", compares[0]["description"])
        self.assertIn("current best [0]=5", compares[0]["description"])
        report = validate_story(tr, profile="selection")
        self.assertTrue(report.ok, report.errors)

    def test_empty_array_stories(self) -> None:
        for profile, algo in (
            ("bubble", "bubble_sort"),
            ("selection", "selection_sort"),
            ("insertion", "insertion_sort"),
        ):
            tr = Trace(algorithm=algo, metadata={"initial": {"array": []}})
            tr.call(algo)
            tr.highlight(indices=[0], kinds={0: "sorted"}, sorted=[0])
            tr.return_(algo, value=[])
            report = apply_story(tr, profile=profile)
            self.assertTrue(report.ok, (profile, report.errors))
            events = tr.to_dict()["events"]
            corpus = " ".join(e.get("description", "") for e in events).lower()
            self.assertIn("empty", corpus)
            self.assertIn("already sorted", corpus)
            self.assertFalse(any(e["type"] == "highlight" for e in events), profile)

    def test_insertion_shifts_become_writes(self) -> None:
        tr = Trace(
            algorithm="insertion_sort",
            metadata={"initial": {"array": [3, 1, 2]}},
        )
        tr.call("insertion_sort")
        tr.assign("key", 1)
        tr.compare(0, 1, values=[3, 1])
        tr.assign("array", [3, 3, 2])  # shift
        tr.assign("array", [1, 3, 2])  # insert key
        tr.return_("insertion_sort", value=[1, 2, 3])

        report = apply_story(tr, profile="insertion")
        self.assertTrue(report.ok, report.errors)
        events = tr.to_dict()["events"]
        types = [e["type"] for e in events]
        self.assertIn("write", types)
        # Whole-array snapshots must become writes; key assign may remain.
        self.assertFalse(
            any(
                e["type"] == "assign" and (e.get("data") or {}).get("name") == "array"
                for e in events
            )
        )
        writes = [e for e in events if e["type"] == "write"]
        self.assertTrue(any("Shift" in (e.get("description") or "") for e in writes))
        self.assertTrue(any("Insert key" in (e.get("description") or "") for e in writes))

    def test_merge_writes_from_array_assign(self) -> None:
        tr = Trace(
            algorithm="merge_sort",
            metadata={"initial": {"array": [2, 1, 4, 3]}},
        )
        tr.call("merge_sort")
        tr.assign("array", [1, 2, 4, 3])
        tr.assign("array", [1, 2, 3, 4])
        tr.return_("merge_sort", value=[1, 2, 3, 4])

        report = apply_story(tr, profile="merge")
        self.assertTrue(report.ok, report.errors)
        writes = [e for e in tr.to_dict()["events"] if e["type"] == "write"]
        self.assertGreaterEqual(len(writes), 2)
        self.assertTrue(
            all(
                "Merge" in (e.get("description") or "")
                and "place" in (e.get("description") or "").lower()
                for e in writes
            )
        )

    def test_validator_flags_line_noise(self) -> None:
        tr = Trace(algorithm="x", metadata={"initial": {"array": [1]}})
        tr.call("x")
        tr.line(3)
        tr.return_("x")
        report = validate_story(tr)
        self.assertFalse(report.ok)
        self.assertTrue(any("noise" in e.lower() for e in report.errors))

    def test_validator_fails_generic_fallback_for_known_algo(self) -> None:
        tr = Trace(algorithm="bubble_sort", metadata={"initial": {"array": [2, 1]}})
        tr.call("bubble_sort")
        tr.compare(0, 1, values=[2, 1])
        tr.swap(0, 1)
        tr.return_("bubble_sort", value=[1, 2])
        # Force generic profile on a known algorithm name
        tr.metadata["story"] = {"profile": "generic", "purpose": "educational"}
        report = validate_story(tr, profile="generic")
        self.assertFalse(report.ok)
        self.assertTrue(any("generic" in e.lower() for e in report.errors))

    def test_validator_fails_selection_contradiction(self) -> None:
        tr = Trace(
            algorithm="selection_sort",
            metadata={"initial": {"array": [5, 4]}},
        )
        tr.call("selection_sort")
        tr.compare(
            1,
            0,
            values=[4, 5],
            description="compare candidate [0]=5 against current best [1]=4.",
        )
        tr.return_("selection_sort")
        tr.metadata["story"] = {"profile": "selection"}
        report = validate_story(tr, profile="selection")
        self.assertFalse(report.ok)
        self.assertTrue(any("candidate" in e.lower() for e in report.errors))

    def test_validator_fails_bad_write(self) -> None:
        tr = Trace(algorithm="insertion_sort", metadata={"initial": {"array": [1, 2]}})
        tr.call("insertion_sort")
        tr._events.append(
            {
                "type": "write",
                "timestamp": 2,
                "data": {"i": "nope", "value": 1},
                "description": "bad",
            }
        )
        tr.return_("insertion_sort")
        tr.metadata["story"] = {"profile": "insertion"}
        report = validate_story(tr, profile="insertion")
        self.assertFalse(report.ok)
        self.assertTrue(any("write" in e.lower() for e in report.errors))

    def test_merge_story_shows_divide_conquer_merge(self) -> None:
        from algoverse import visualize

        @visualize(open_player=False, write=False, story="auto", control_flow=False)
        def merge_sort(arr):
            def sort_range(lo, hi):
                if hi - lo <= 1:
                    return
                mid = (lo + hi) // 2
                sort_range(lo, mid)
                sort_range(mid, hi)
                left = [arr[i] for i in range(lo, mid)]
                right = [arr[i] for i in range(mid, hi)]
                i = j = 0
                k = lo
                while i < len(left) and j < len(right):
                    if left[i] <= right[j]:
                        arr[k] = left[i]
                        i += 1
                    else:
                        arr[k] = right[j]
                        j += 1
                    k += 1
                while i < len(left):
                    arr[k] = left[i]
                    i += 1
                    k += 1
                while j < len(right):
                    arr[k] = right[j]
                    j += 1
                    k += 1

            sort_range(0, len(arr))
            return arr

        merge_sort([5, 4, 3, 2])
        tr = merge_sort.last_trace
        assert tr is not None
        corpus = " ".join(
            str(e.get("description") or "") for e in tr.to_dict()["events"]
        ).lower()
        self.assertIn("divide", corpus)
        self.assertIn("conquer", corpus)
        self.assertIn("merge", corpus)
        self.assertTrue(
            any(e["type"] == "write" for e in tr.to_dict()["events"]),
            "merge must emit visible writes",
        )
        report = validate_story(tr, profile="merge")
        self.assertTrue(report.ok, report.errors)

        # Player-style reduce must end ascending (not stuck on reverse input).
        arr = list(tr.metadata["initial"]["array"])
        for e in tr.to_dict()["events"]:
            d = e.get("data") or {}
            if e["type"] == "swap":
                i, j = int(d["i"]), int(d["j"])
                arr[i], arr[j] = arr[j], arr[i]
            elif e["type"] == "write":
                arr[int(d["i"])] = d["value"]
        self.assertEqual(arr, sorted(tr.metadata["initial"]["array"]))

    def test_quick_story_shows_pivot_partition_conquer(self) -> None:
        from algoverse import visualize

        @visualize(open_player=False, write=False, story="auto", control_flow=False)
        def quick_sort(arr):
            def partition(lo, hi):
                pivot = arr[hi]
                i = lo
                for j in range(lo, hi):
                    if arr[j] <= pivot:
                        arr[i], arr[j] = arr[j], arr[i]
                        i += 1
                arr[i], arr[hi] = arr[hi], arr[i]
                return i

            def qs(lo, hi):
                if lo < hi:
                    p = partition(lo, hi)
                    qs(lo, p - 1)
                    qs(p + 1, hi)

            if arr:
                qs(0, len(arr) - 1)
            return arr

        quick_sort([5, 4, 3, 2])
        tr = quick_sort.last_trace
        assert tr is not None
        corpus = " ".join(
            str(e.get("description") or "") for e in tr.to_dict()["events"]
        ).lower()
        self.assertIn("pivot", corpus)
        self.assertIn("partition", corpus)
        self.assertIn("conquer", corpus)
        report = validate_story(tr, profile="quick")
        self.assertTrue(report.ok, report.errors)

    def test_dedicated_profiles_are_not_generic_transforms(self) -> None:
        from algoverse.story.profiles import PROFILES, transform_generic

        for name in ("insertion", "merge", "quick", "bfs", "dfs", "dijkstra"):
            self.assertIsNot(PROFILES[name], transform_generic, name)


if __name__ == "__main__":
    unittest.main()
