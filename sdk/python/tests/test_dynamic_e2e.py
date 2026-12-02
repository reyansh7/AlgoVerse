"""
Dynamic end-to-end tests — run real algorithms / structure plugins and
assert Trace IR reduce semantics (not story narration).

Run::

  set ALGOVERSE_NO_PLAYER=1
  python -m unittest discover -s sdk/python/tests -p "test_dynamic_e2e.py" -v
"""

from __future__ import annotations

import os
import unittest

os.environ.setdefault("ALGOVERSE_NO_PLAYER", "1")

from algoverse import visualize
from algoverse.instrument.structures import (
    TraceGraph,
    TraceHeap,
    TraceLinkedList,
    TraceMap,
    TraceQueue,
    TraceStack,
    TraceTable,
    TraceTree,
    TraceTrie,
)


def _reduce_array(doc: dict) -> list:
    """Minimal player-style reduce for array (+ swap/write)."""
    initial = doc["metadata"]["initial"]
    arr = list(initial.get("array") or [])
    for e in doc["events"]:
        d = e.get("data") or {}
        t = e["type"]
        if t == "swap":
            i, j = int(d["i"]), int(d["j"])
            arr[i], arr[j] = arr[j], arr[i]
        elif t == "write":
            arr[int(d["i"])] = d["value"]
        elif t == "struct" and d.get("name") == "array" and isinstance(d.get("value"), list):
            arr = list(d["value"])
    return arr


def _last_struct(doc: dict, name: str):
    val = doc["metadata"]["initial"].get(name)
    for e in doc["events"]:
        if e["type"] == "struct" and (e.get("data") or {}).get("name") == name:
            val = e["data"]["value"]
    return val


class DynamicSortE2E(unittest.TestCase):
    def test_bubble_visualize_sorts_ascending(self) -> None:
        @visualize(open_player=False, write=False, wrap=True)
        def bubble_sort(arr):
            n = len(arr)
            for i in range(n - 1):
                for j in range(n - i - 1):
                    if arr[j] > arr[j + 1]:
                        arr[j], arr[j + 1] = arr[j + 1], arr[j]
            return arr

        result = bubble_sort([5, 4, 3, 2])
        self.assertEqual(result, [2, 3, 4, 5])
        tr = bubble_sort.last_trace
        assert tr is not None
        doc = tr.to_dict()
        self.assertIn(doc["version"], ("0.1", "0.2", "0.3"))
        self.assertEqual(_reduce_array(doc), [2, 3, 4, 5])
        types = {e["type"] for e in doc["events"]}
        self.assertTrue({"compare", "swap"} & types or "write" in types)

    def test_merge_visualize_sorts_and_emits_writes_or_swaps(self) -> None:
        @visualize(open_player=False, write=False, wrap=True)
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

        result = merge_sort([5, 4, 3, 2])
        self.assertEqual(result, [2, 3, 4, 5])
        doc = merge_sort.last_trace.to_dict()  # type: ignore[union-attr]
        self.assertEqual(_reduce_array(doc), [2, 3, 4, 5])
        self.assertTrue(
            any(e["type"] in ("write", "swap") for e in doc["events"]),
            "merge must mutate via write or swap",
        )


class DynamicStructureE2E(unittest.TestCase):
    def test_stack_lifecycle(self) -> None:
        tr, st = TraceStack.tracked([], algorithm="dyn_stack")
        st.push(1)
        st.push(2)
        self.assertEqual(st.pop(), 2)
        doc = tr.to_dict()
        self.assertEqual(doc["version"], "0.2")
        self.assertEqual(_last_struct(doc, "stack"), [1])

    def test_queue_lifecycle(self) -> None:
        tr, q = TraceQueue.tracked([], algorithm="dyn_queue")
        q.enqueue("a")
        q.enqueue("b")
        self.assertEqual(q.dequeue(), "a")
        self.assertEqual(_last_struct(tr.to_dict(), "queue"), ["b"])

    def test_map_put_get(self) -> None:
        tr, m = TraceMap.tracked(algorithm="dyn_map")
        m.put("k", 42)
        self.assertEqual(m.get("k"), 42)
        doc = tr.to_dict()
        self.assertEqual(_last_struct(doc, "map"), {"k": 42})
        self.assertTrue(any(e["type"] == "focus" for e in doc["events"]))

    def test_heap_orders_min(self) -> None:
        tr, h = TraceHeap.tracked([5, 1, 3], algorithm="dyn_heap")
        h.push(0)
        self.assertEqual(h.pop(), 0)
        snap = _last_struct(tr.to_dict(), "heap")
        self.assertIsInstance(snap, list)
        self.assertEqual(min(snap), 1)

    def test_tree_insert_emits_nodes(self) -> None:
        tr, tree = TraceTree.tracked(algorithm="dyn_tree")
        root = tree.insert(5)
        child = tree.insert(3, parent=root)
        doc = tr.to_dict()
        nodes = [e for e in doc["events"] if e["type"] == "node"]
        self.assertGreaterEqual(len(nodes), 2)
        self.assertEqual(nodes[0]["data"]["id"], root)
        self.assertEqual(nodes[1]["data"]["id"], child)

    def test_graph_visit_focus(self) -> None:
        tr, g = TraceGraph.tracked(algorithm="dyn_graph")
        a = g.add_node("A")
        b = g.add_node("B")
        g.add_edge(a, b)
        g.visit(a)
        doc = tr.to_dict()
        self.assertTrue(any(e["type"] == "edge" for e in doc["events"]))
        self.assertTrue(any(e["type"] == "focus" for e in doc["events"]))
        graph = _last_struct(doc, "graph")
        self.assertEqual(len(graph["nodes"]), 2)
        self.assertEqual(len(graph["edges"]), 1)

    def test_list_append_links_head(self) -> None:
        tr, ll = TraceLinkedList.tracked(algorithm="dyn_list")
        ll.append(10)
        ll.append(20)
        doc = tr.to_dict()
        lst = _last_struct(doc, "list")
        self.assertEqual(lst["head"], "n1")
        self.assertEqual(len(lst["nodes"]), 2)
        self.assertTrue(any(e["type"] == "link" for e in doc["events"]))

    def test_table_cell_write(self) -> None:
        tr, table = TraceTable.tracked(2, 3, algorithm="dyn_dp")
        table.set(1, 2, 99)
        self.assertEqual(table.get(1, 2), 99)
        snap = _last_struct(tr.to_dict(), "table")
        self.assertEqual(snap[1][2], 99)

    def test_trie_insert_char(self) -> None:
        tr, trie = TraceTrie.tracked(algorithm="dyn_trie")
        trie.insert_char("c")
        doc = tr.to_dict()
        self.assertTrue(any(e["type"] == "node" for e in doc["events"]))
        t = _last_struct(doc, "trie")
        self.assertGreaterEqual(len(t["nodes"]), 2)


class DynamicTraceContract(unittest.TestCase):
    def test_no_algorithm_branch_needed_in_doc(self) -> None:
        """Any supported structure Trace must be playable from events alone."""
        tr, st = TraceStack.tracked([1], algorithm="contract")
        st.push(2)
        doc = tr.to_dict()
        # Player ignores algorithm — only version/events/metadata matter.
        self.assertIn("events", doc)
        self.assertIn("initial", doc["metadata"])
        for e in doc["events"]:
            self.assertIn("type", e)
            self.assertIn("data", e)
            self.assertIn("timestamp", e)


if __name__ == "__main__":
    unittest.main()
