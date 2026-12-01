"""Producer presentation intent — structure/views without algorithm sniffing."""

from __future__ import annotations

import os
import unittest

os.environ.setdefault("ALGOVERSE_NO_PLAYER", "1")

from algoverse import visualize


class PresentationTests(unittest.TestCase):
    def test_structure_heap_dual_seeds_and_presentation(self) -> None:
        @visualize(structure="heap", views=["heap", "array", "output"], open_player=False, wrap=True)
        def sift_once(arr):
            if arr[0] > arr[1]:
                arr[0], arr[1] = arr[1], arr[0]
            return [arr[0]]

        out = sift_once([5, 1, 3])
        self.assertEqual(out, [1])
        doc = sift_once.last_trace.to_dict()
        initial = doc["metadata"]["initial"]
        self.assertEqual(initial["array"], [5, 1, 3])
        self.assertEqual(initial["heap"], [5, 1, 3])
        presentation = doc["metadata"]["presentation"]
        self.assertEqual(presentation["primaryStructure"], "heap")
        self.assertIn("heap", presentation["views"])
        self.assertIn("array", presentation["views"])
        self.assertEqual(presentation["roles"]["output"], "destination")
        # Index ops still emitted — Player/reduce sync both vectors.
        types = {e["type"] for e in doc["events"]}
        self.assertIn("swap", types)


if __name__ == "__main__":
    unittest.main()
