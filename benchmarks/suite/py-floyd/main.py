import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
inf = 10**9
dist = [[inf] * n for _ in range(n)]
for i in range(n):
    dist[i][i] = 0
for _ in range(m):
    u, v, w = next(it) - 1, next(it) - 1, next(it)
    if w < dist[u][v]:
        dist[u][v] = w
for k in range(n):
    for i in range(n):
        for j in range(n):
            cand = dist[i][k] + dist[k][j]
            if cand < dist[i][j]:
                dist[i][j] = cand
for row in dist:
    print(*( -1 if x >= inf else x for x in row))
