import sys
from collections import deque
data = list(map(int, sys.stdin.read().split()))
n, m = data[0], data[1]
it = iter(data[2:])
g = [[] for _ in range(n)]
indeg = [0] * n
for _ in range(m):
    a, b = next(it), next(it)
    g[b].append(a)
    indeg[a] += 1
q = deque(i for i in range(n) if indeg[i] == 0)
seen = 0
while q:
    u = q.popleft()
    seen += 1
    for v in g[u]:
        indeg[v] -= 1
        if indeg[v] == 0:
            q.append(v)
print(1 if seen == n else 0)
