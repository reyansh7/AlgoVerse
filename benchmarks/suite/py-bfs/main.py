import sys
from collections import deque

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
graph = [[] for _ in range(n + 1)]
for _ in range(m):
    u, v = next(it), next(it)
    graph[u].append(v)
    graph[v].append(u)
start = next(it)
seen = [False] * (n + 1)
order = []
queue = deque([start])
seen[start] = True
while queue:
    u = queue.popleft()
    order.append(u)
    for v in graph[u]:
        if not seen[v]:
            seen[v] = True
            queue.append(v)
print(*order)
