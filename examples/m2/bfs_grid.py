"""M2 workload 2: breadth-first search over a dict[int, list[int]] grid graph.

Run:  python examples/m2/bfs_grid.py
"""

from collections import deque

from algoverse import trace

WIDTH, HEIGHT = 6, 5
WALLS = {8, 14, 15, 20, 21, 27}


def grid_graph(width, height, walls):
    graph = {}
    for y in range(height):
        for x in range(width):
            node = y * width + x
            if node in walls:
                continue
            neighbours = []
            for dx, dy in ((1, 0), (0, 1), (-1, 0), (0, -1)):
                nx, ny = x + dx, y + dy
                other = ny * width + nx
                if 0 <= nx < width and 0 <= ny < height and other not in walls:
                    neighbours.append(other)
            graph[node] = neighbours
    return graph


@trace
def shortest_path(graph, start, goal):
    parent = {start: None}
    queue = deque([start])
    while queue:
        node = queue.popleft()
        if node == goal:
            break
        for nxt in graph[node]:
            if nxt not in parent:
                parent[nxt] = node
                queue.append(nxt)
    path = []
    node = goal
    while node is not None:
        path.append(node)
        node = parent.get(node)
    path.reverse()
    return path


if __name__ == "__main__":
    g = grid_graph(WIDTH, HEIGHT, WALLS)
    print(shortest_path(g, 0, WIDTH * HEIGHT - 1))
