import sys
from collections import deque

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
graph = [[] for _ in range(n + 1)]
indeg = [0] * (n + 1)
for _ in range(m):
    u, v = next(it), next(it)
    graph[u].append(v)
    indeg[v] += 1
queue = deque(i for i in range(1, n + 1) if indeg[i] == 0)
order = []
while queue:
    u = queue.popleft()
    order.append(u)
    for v in graph[u]:
        indeg[v] -= 1
        if indeg[v] == 0:
            queue.append(v)
print(*order)
