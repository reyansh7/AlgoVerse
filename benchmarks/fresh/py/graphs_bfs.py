from collections import deque

graph = {
    0: [1, 2],
    1: [3],
    2: [3, 4],
    3: [5],
    4: [5],
    5: [6],
    6: [],
}


def bfs(start):
    dist = {start: 0}
    parent = {start: None}
    q = deque([start])
    while q:
        u = q.popleft()
        for v in graph[u]:
            if v not in dist:
                dist[v] = dist[u] + 1
                parent[v] = u
                q.append(v)
    return dist, parent


d, p = bfs(0)
print(d)
path = []
node = 6
while node is not None:
    path.append(node)
    node = p[node]
print(path[::-1])
