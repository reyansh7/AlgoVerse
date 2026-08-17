"""Smoke tests for educational structure plugins (Trace IR v0.2)."""

from __future__ import annotations

import unittest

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


class StructurePluginTests(unittest.TestCase):
    def test_stack_push_pop(self) -> None:
        tr, st = TraceStack.tracked([], algorithm="stack_demo")
        st.push(1)
        st.push(2)
        self.assertEqual(st.pop(), 2)
        doc = tr.to_dict()
        self.assertEqual(doc["version"], "0.2")
        self.assertTrue(any(e["type"] == "struct" for e in doc["events"]))

    def test_queue_and_map(self) -> None:
        tr, q = TraceQueue.tracked(algorithm="q")
        q.enqueue("a")
        q.dequeue()
        tr2, m = TraceMap.tracked(algorithm="m")
        m.put("x", 1)
        self.assertEqual(m.get("x"), 1)
        self.assertEqual(tr2.to_dict()["version"], "0.2")

    def test_tree_graph_heap_list_table_trie(self) -> None:
        _, tree = TraceTree.tracked()
        tree.insert(5)
        tree.insert(3, parent="n1")

        _, g = TraceGraph.tracked()
        a = g.add_node("A")
        b = g.add_node("B")
        g.add_edge(a, b)
        g.visit(a)

        _, h = TraceHeap.tracked([3, 1, 2])
        h.push(0)

        _, ll = TraceLinkedList.tracked()
        ll.append(10)

        _, table = TraceTable.tracked(2, 2)
        table.set(0, 1, 9)

        _, trie = TraceTrie.tracked()
        trie.insert_char("a")

        self.assertEqual(tree.trace.to_dict()["version"], "0.2")
        self.assertEqual(g.trace.to_dict()["version"], "0.2")


if __name__ == "__main__":
    unittest.main()
