"""M5 example: depth-first search with an explicit stack on a dict adjacency.

The graph panel comes from M4 recognition (an adjacency whose entries name
its own nodes); visited and frontier roles come from the recorded set and
stack, never from names.
"""

from algoverse import trace

ROADS = {
    "A": ["B", "C"],
    "B": ["A", "D", "E"],
    "C": ["A", "F"],
    "D": ["B"],
    "E": ["B", "F", "G"],
    "F": ["C", "E", "H"],
    "G": ["E", "H"],
    "H": ["F", "G"],
}


@trace
def explore(graph, start):
    seen = set()
    todo = [start]
    order = []
    while todo:
        here = todo.pop()
        if here in seen:
            continue
        seen.add(here)
        order.append(here)
        for nxt in reversed(graph[here]):
            if nxt not in seen:
                todo.append(nxt)
    return order


if __name__ == "__main__":
    print(explore(ROADS, "A"))
