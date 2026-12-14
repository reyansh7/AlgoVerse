"""Generate deterministic Trace IR v0.2 fixtures for visual/e2e testing.

Writes stack/queue/trie/table/map traces into legacy/web-app/public/traces/e2e/. Each trace
is hand-narrated with generic events only (struct / node / focus / assign) so
the fixtures exercise renderer routing by structure presence, not algorithms.

Run:  python scripts/gen_struct_fixtures.py
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sdk" / "python"))

from algoverse import Trace  # noqa: E402

OUT = ROOT / "legacy" / "web-app" / "public" / "traces" / "e2e"


def save(tr: Trace, name: str) -> None:
    path = OUT / f"{name}.trace.json"
    tr.save(str(path))
    print(f"wrote {path.relative_to(ROOT)}")


def stack_fixture() -> None:
    tr = Trace(algorithm="stack_ops", metadata={"initial": {"stack": []}})
    tr.call("stack_ops", description="Push two, then pop one")
    tr.struct("stack", [7], phase="push", description="Push 7")
    tr.struct("stack", [7, 3], phase="push", description="Push 3")
    tr.focus(structure="stack", index=1, description="Peek top")
    tr.struct("stack", [7], phase="pop", description="Pop 3")
    tr.return_("stack_ops")
    save(tr, "stack")


def queue_fixture() -> None:
    tr = Trace(algorithm="queue_ops", metadata={"initial": {"queue": []}})
    tr.call("queue_ops", description="Enqueue two, dequeue one")
    tr.struct("queue", [11], phase="enqueue", description="Enqueue 11")
    tr.struct("queue", [11, 5], phase="enqueue", description="Enqueue 5")
    tr.focus(structure="queue", index=0, description="Inspect front")
    tr.struct("queue", [5], phase="dequeue", description="Dequeue 11")
    tr.return_("queue_ops")
    save(tr, "queue")


def trie_fixture() -> None:
    # Insert "cat" then "car": shared prefix c-a, branching at 'a'.
    tr = Trace(
        algorithm="trie_insert",
        metadata={"initial": {"trie": {"root": None, "nodes": []}}},
    )
    tr.call("insert", args={"word": "cat"}, description='Insert "cat"')
    tr.node("create", id="n-c", value="c", structure="trie", description="Root child 'c'")
    tr.node(
        "create",
        id="n-a",
        value="a",
        parent="n-c",
        structure="trie",
        description="Child 'a'",
    )
    tr.node(
        "create",
        id="n-t",
        value="t",
        parent="n-a",
        structure="trie",
        description="Terminal 't'",
    )
    tr.focus(entity="n-t", structure="trie", description='"cat" complete')
    tr.return_("insert")

    tr.call("insert", args={"word": "car"}, description='Insert "car"')
    tr.highlight(nodes=["n-c"], kinds={"n-c": "visited"}, description="Walk 'c'")
    tr.highlight(nodes=["n-a"], kinds={"n-a": "visited"}, description="Walk 'a'")
    tr.node(
        "create",
        id="n-r",
        value="r",
        parent="n-a",
        structure="trie",
        description="Branch 'r'",
    )
    tr.focus(entity="n-r", structure="trie", description='"car" complete')
    tr.return_("insert")
    save(tr, "trie")


def table_fixture() -> None:
    # Tiny 0/1-knapsack-shaped DP fills; values illustrative only.
    tr = Trace(algorithm="dp_fill", metadata={"initial": {"table": [[0, 0], [0, 0]]}})
    tr.call("dp_fill", description="Fill DP cells row-major")
    tr.assign("i", 0)
    tr.struct("table", [[6, 6], [0, 0]], phase="row 0", description="dp[0][*] = row 0")
    tr.assign("i", 1)
    tr.struct("table", [[6, 6], [6, 10]], phase="row 1", description="dp[1][*] relaxed")
    tr.focus(structure="table", index=3, description="Answer at dp[1][1]")
    tr.return_("dp_fill", value=10)
    save(tr, "table")


def map_fixture() -> None:
    tr = Trace(algorithm="map_ops", metadata={"initial": {"map": {}}})
    tr.call("map_ops", description="Put, overwrite, delete")
    tr.struct("map", {"a": 1}, phase="put", description="a = 1")
    tr.struct("map", {"a": 1, "b": 2}, phase="put", description="b = 2")
    tr.focus(structure="map", description="Lookup b")
    tr.struct("map", {"a": 9, "b": 2}, phase="overwrite", description="a ← 9")
    tr.struct("map", {"b": 2}, phase="delete", description="Delete a")
    tr.return_("map_ops")
    save(tr, "map")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    stack_fixture()
    queue_fixture()
    trie_fixture()
    table_fixture()
    map_fixture()
