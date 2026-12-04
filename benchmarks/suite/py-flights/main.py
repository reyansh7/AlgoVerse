import sys
data = list(map(int, sys.stdin.read().split()))
n, m, src, dst, k = data[:5]
flights = [data[5 + 3 * i:8 + 3 * i] for i in range(m)]
inf = 10 ** 15
dist = [inf] * n
dist[src] = 0
for _ in range(k + 1):
    nxt = dist[:]
    for u, v, w in flights:
        if dist[u] + w < nxt[v]:
            nxt[v] = dist[u] + w
    dist = nxt
print(-1 if dist[dst] >= inf else dist[dst])
