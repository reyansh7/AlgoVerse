import heapq
import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
graph = [[] for _ in range(n + 1)]
for _ in range(m):
    u, v, w = next(it), next(it), next(it)
    graph[u].append((v, w))
start = next(it)
inf = 10**18
dist = [inf] * (n + 1)
dist[start] = 0
heap = [(0, start)]
while heap:
    d, u = heapq.heappop(heap)
    if d != dist[u]:
        continue
    for v, w in graph[u]:
        nd = d + w
        if nd < dist[v]:
            dist[v] = nd
            heapq.heappush(heap, (nd, v))
print(*(0 if x >= inf else x for x in dist[1:]))
