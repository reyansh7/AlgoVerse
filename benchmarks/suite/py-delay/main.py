import sys
import heapq
data = list(map(int, sys.stdin.read().split()))
n, m, start = data[:3]
g = [[] for _ in range(n + 1)]
it = iter(data[3:])
for _ in range(m):
    u, v, w = next(it), next(it), next(it)
    g[u].append((v, w))
inf = 10 ** 15
dist = [inf] * (n + 1)
dist[start] = 0
heap = [(0, start)]
while heap:
    d, u = heapq.heappop(heap)
    if d != dist[u]:
        continue
    for v, w in g[u]:
        if d + w < dist[v]:
            dist[v] = d + w
            heapq.heappush(heap, (dist[v], v))
ans = max(x for x in dist[1:] if x < inf)
print(-1 if any(x >= inf for x in dist[1:]) else ans)
