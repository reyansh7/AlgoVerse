"""BFS teaching demo — graph + frontier queue.

Run::

  Remove-Item Env:ALGOVERSE_NO_PLAYER -ErrorAction SilentlyContinue
  $env:PYTHONPATH='sdk/python'
  python my_bfs_demo.py
"""

from __future__ import annotations

from algoverse.instrument.structures import TraceGraph
from algoverse.story import apply_story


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
    # Seed full graph before construction emits so story can drop partial structs.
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
        tr.assign("queue", list(queue))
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

    tr.assign(
        "visited",
        sorted(visited),
        description=f"All reachable nodes visited: {sorted(visited)}.",
    )
    tr.return_("bfs", value=sorted(visited))
    apply_story(tr, profile="bfs")

    from algoverse.viewer import try_open_viewer

    doc = tr.to_dict()
    try_open_viewer(doc, port=3210, open_browser=True)
    print("visited:", sorted(visited))
    print("frames:", len(doc["events"]))
    print("profile:", (doc.get("metadata") or {}).get("story", {}).get("profile"))
    print("player: http://127.0.0.1:3210/")


if __name__ == "__main__":
    run_bfs()
