import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
edges = []
for _ in range(m):
    edges.append((next(it), next(it), next(it)))
start = next(it)
inf = 10**18
dist = [inf] * (n + 1)
dist[start] = 0
for _ in range(n - 1):
    for u, v, w in edges:
        if dist[u] < inf and dist[u] + w < dist[v]:
            dist[v] = dist[u] + w
print(*(0 if x >= inf else x for x in dist[1:]))
