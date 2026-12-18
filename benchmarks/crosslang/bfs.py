def bfs(adj, start):
    """List-of-lists adjacency (same shape as the C++/Java ports)."""
    seen = {start}
    q = [start]
    order = []
    while q:
        u = q.pop(0)
        order.append(u)
        for v in adj[u]:
            if v not in seen:
                seen.add(v)
                q.append(v)
    return len(order)


print(bfs([[1, 2], [0, 3], [0], [1]], 0))
