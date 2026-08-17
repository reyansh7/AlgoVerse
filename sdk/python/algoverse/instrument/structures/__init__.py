"""
Structure plugins — TraceStructure base and educational structures.

Array (TraceArray) remains the primary v0.1 teaching surface; other plugins
emit Trace IR v0.2 ``struct`` / ``node`` / ``focus`` events.
"""

from __future__ import annotations

from algoverse.instrument.structures.array import TraceArray
from algoverse.instrument.structures.base import TraceStructure
from algoverse.instrument.structures.graph import TraceGraph
from algoverse.instrument.structures.heap import TraceHeap
from algoverse.instrument.structures.list import TraceLinkedList
from algoverse.instrument.structures.map import TraceMap
from algoverse.instrument.structures.queue import TraceQueue
from algoverse.instrument.structures.stack import TraceStack
from algoverse.instrument.structures.table import TraceTable
from algoverse.instrument.structures.tree import TraceTree
from algoverse.instrument.structures.trie import TraceTrie

__all__ = [
    "TraceStructure",
    "TraceArray",
    "TraceStack",
    "TraceQueue",
    "TraceMap",
    "TraceTree",
    "TraceHeap",
    "TraceGraph",
    "TraceLinkedList",
    "TraceTable",
    "TraceTrie",
]
