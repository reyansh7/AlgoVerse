from collections import deque


def bfs(adj, start):
    """Dict adjacency + queue frontier (same shape as the C++/Java ports)."""
    seen = {start}
    q = deque([start])
    order = []
    while q:
        u = q.popleft()
        order.append(u)
        for v in adj[u]:
            if v not in seen:
                seen.add(v)
                q.append(v)
    return len(order)


print(bfs({0: [1, 2], 1: [0, 3], 2: [0], 3: [1]}, 0))
