"""Dynamic AlgoVerse playground — run an algorithm, emit a Trace, open the player.

From the repo root::

    pip install -e sdk/python
    python examples/dynamic_playground.py

Or pick a demo::

    python examples/dynamic_playground.py bubble
    python examples/dynamic_playground.py binary
    python examples/dynamic_playground.py heap
    python examples/dynamic_playground.py bfs
    python examples/dynamic_playground.py knapsack

Via npm (sets PYTHONPATH for you)::

    npm run example:dynamic
    npm run example:dynamic -- heap

The embedded player starts at http://127.0.0.1:3210/ — no ``npm run dev`` needed.

Headless::

    set ALGOVERSE_NO_PLAYER=1
    python examples/dynamic_playground.py bubble
"""

from __future__ import annotations

import os
import sys
from typing import Any, Callable

from algoverse import visualize
from algoverse.instrument.structures import TraceGraph, TraceTable
from algoverse.story import apply_story
from algoverse.viewer import try_open_viewer


# ---------------------------------------------------------------------------
# Array algorithms — @visualize wraps the list and opens the player
# ---------------------------------------------------------------------------


@visualize(algorithm="bubble_sort")
def bubble_sort(arr):
    n = len(arr)
    for i in range(n - 1):
        for j in range(n - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr


@visualize(algorithm="binary_search")
def binary_search(arr):
    target = 7
    lo, hi = 0, len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        if arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1


@visualize(algorithm="heap_sort", structure="heap", views=["heap", "array"])
def heap_sort(arr):
    def sift_down(start: int, end: int) -> None:
        root = start
        while True:
            child = 2 * root + 1
            if child > end:
                break
            if child + 1 <= end and arr[child] < arr[child + 1]:
                child += 1
            if arr[root] < arr[child]:
                arr[root], arr[child] = arr[child], arr[root]
                root = child
            else:
                break

    n = len(arr)
    for start in range(n // 2 - 1, -1, -1):
        sift_down(start, n - 1)
    for end in range(n - 1, 0, -1):
        arr[0], arr[end] = arr[end], arr[0]
        sift_down(0, end - 1)
    return arr


def _report_visualize(fn: Any, result: Any) -> None:
    print("result:", result)
    if getattr(fn, "last_player_url", None):
        print("player:", fn.last_player_url)
    tr = getattr(fn, "last_trace", None)
    if tr is not None:
        doc = tr.to_dict()
        print("events:", len(doc.get("events") or []))
        story = (doc.get("metadata") or {}).get("story") or {}
        if story.get("profile"):
            print("story:", story["profile"])


def run_bubble() -> None:
    result = bubble_sort([5, 1, 4, 2, 8, 3])
    _report_visualize(bubble_sort, result)


def run_binary() -> None:
    result = binary_search([1, 3, 5, 7, 9, 11, 13])
    print("target: 7")
    _report_visualize(binary_search, result)


def run_heap() -> None:
    result = heap_sort([5, 1, 8, 3, 2])
    _report_visualize(heap_sort, result)


# ---------------------------------------------------------------------------
# Structure plugins — graph BFS and DP table
# ---------------------------------------------------------------------------


# The embedded player renders every structure the canonical reducer emits:
# array, graph, tree, trie, list, heap, stack, queue, table, map, output.
EMBED_RENDERABLE = frozenset(
    {"array", "graph", "tree", "trie", "list", "heap", "stack", "queue", "table", "map", "output"}
)


def _viewer_port() -> int:
    return int(os.environ.get("ALGOVERSE_VIEWER_PORT") or 3210)


def _warn_if_unrenderable(doc: dict[str, Any]) -> None:
    presentation = (doc.get("metadata") or {}).get("presentation") or {}
    primary = presentation.get("primaryStructure")
    if primary and primary not in EMBED_RENDERABLE:
        print(
            f"note: the embedded player has no '{primary}' renderer yet — "
            "the trace is valid but the stage will be blank.",
        )


def _open(tr: Any, *, extra: str = "") -> None:
    apply_story(tr, profile="auto")
    doc = tr.to_dict()
    skip_player = os.environ.get("ALGOVERSE_NO_PLAYER", "").strip().lower() in (
        "1",
        "true",
        "yes",
        "on",
    )
    port = _viewer_port()
    if not skip_player:
        try_open_viewer(doc, port=port, open_browser=True)
    print(extra)
    _warn_if_unrenderable(doc)
    print("events:", len(doc.get("events") or []))
    story = (doc.get("metadata") or {}).get("story") or {}
    if story.get("profile"):
        print("story:", story["profile"])
    if not skip_player:
        print(f"player: http://127.0.0.1:{port}/")


def run_bfs() -> None:
    tr, g = TraceGraph.tracked(algorithm="bfs")
    layout = {
        "A": (0, 0),
        "B": (2, 0),
        "C": (0, 2),
        "D": (2, 2),
        "E": (-1.5, 2),
    }
    graph_ir = {
        "directed": False,
        "nodes": [
            {"id": nid, "value": nid, "x": xy[0], "y": xy[1]}
            for nid, xy in layout.items()
        ],
        "edges": [
            {"id": "eAB", "from": "A", "to": "B"},
            {"id": "eAC", "from": "A", "to": "C"},
            {"id": "eBD", "from": "B", "to": "D"},
            {"id": "eCD", "from": "C", "to": "D"},
            {"id": "eCE", "from": "C", "to": "E"},
        ],
    }
    tr.metadata["initial"]["graph"] = graph_ir
    tr.metadata["initial"]["queue"] = []
    tr.metadata["presentation"] = {
        "primaryStructure": "graph",
        "views": ["graph", "queue"],
    }

    a = g.add_node("A", node_id="A")
    b = g.add_node("B", node_id="B")
    c = g.add_node("C", node_id="C")
    d = g.add_node("D", node_id="D")
    e = g.add_node("E", node_id="E")
    g.add_edge(a, b)
    g.add_edge(a, c)
    g.add_edge(b, d)
    g.add_edge(c, d)
    g.add_edge(c, e)
    tr.struct("graph", graph_ir, description="Graph ready for BFS from A.")

    adj = {
        "A": ["B", "C"],
        "B": ["A", "D"],
        "C": ["A", "D", "E"],
        "D": ["B", "C"],
        "E": ["C"],
    }

    tr.call("bfs", args={"start": "A"})
    queue = ["A"]
    visited: set[str] = set()
    tr.struct("queue", list(queue))
    tr.assign("queue", list(queue), description="Enqueue start A into the frontier.")
    tr.highlight(nodes=["A"], description="Start at A — the frontier holds only A.")

    while queue:
        u = queue.pop(0)
        tr.struct("queue", list(queue))
        tr.assign("curr", u, description=f"Dequeue {u} from the frontier.")
        g.visit(u)
        visited.add(u)
        tr.assign("visited", sorted(visited), description=f"Mark {u} visited.")
        tr.highlight(
            nodes=[u],
            description=f"Visit {u}. Explore its undiscovered neighbours next.",
        )
        for v in adj[u]:
            if v in visited or v in queue:
                continue
            queue.append(v)
            tr.struct("queue", list(queue))
            tr.assign(
                "queue",
                list(queue),
                description=f"Discover {v} from {u} — enqueue it onto the frontier.",
            )
            edge_ids = {edge["id"] for edge in graph_ir["edges"]}
            edge_id = f"e{u}{v}" if f"e{u}{v}" in edge_ids else f"e{v}{u}"
            tr.highlight(
                nodes=[u, v],
                edges=[edge_id],
                description=f"Frontier grows: discover {v} from {u}.",
            )

    tr.return_("bfs", value=sorted(visited))
    _open(tr, extra=f"visited: {sorted(visited)}")


def run_knapsack() -> None:
    """0/1 knapsack on a small DP table — tests TraceTable + story."""
    weights = [2, 3, 4]
    values = [3, 4, 5]
    cap = 5
    n = len(weights)
    tr, table = TraceTable.tracked(n + 1, cap + 1, algorithm="knapsack")
    tr.metadata["presentation"] = {
        "primaryStructure": "table",
        "views": ["table"],
    }
    tr.call("knapsack", args={"capacity": cap})

    for i in range(1, n + 1):
        w, v = weights[i - 1], values[i - 1]
        for c in range(cap + 1):
            skip = table.get(i - 1, c)
            take = skip
            if w <= c:
                take = table.get(i - 1, c - w) + v
            table.set(i, c, max(skip, take))

    answer = table.get(n, cap)
    tr.return_("knapsack", value=answer)
    _open(tr, extra=f"max value: {answer}")


DEMOS: dict[str, tuple[str, Callable[[], None]]] = {
    "bubble": ("bubble sort on [5, 1, 4, 2, 8, 3]", run_bubble),
    "binary": ("binary search for 7 in a sorted array", run_binary),
    "heap": ("heap sort (array + heap view)", run_heap),
    "bfs": ("BFS on a 5-node graph", run_bfs),
    "knapsack": ("0/1 knapsack DP table", run_knapsack),
}


def main(argv: list[str]) -> int:
    name = (argv[1] if len(argv) > 1 else "bubble").strip().lower()
    if name in ("-h", "--help", "help"):
        print(__doc__)
        print("Demos:")
        for key, (desc, _) in DEMOS.items():
            print(f"  {key:10}  {desc}")
        return 0
    if name not in DEMOS:
        print(f"Unknown demo {name!r}. Choose one of: {', '.join(DEMOS)}")
        return 2
    desc, fn = DEMOS[name]
    print(f"Running {name} — {desc}", flush=True)
    fn()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
