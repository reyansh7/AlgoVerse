import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
graph = [[] for _ in range(n + 1)]
rev = [[] for _ in range(n + 1)]
for _ in range(m):
    u, v = next(it), next(it)
    graph[u].append(v)
    rev[v].append(u)
order = []
seen = [False] * (n + 1)


def dfs(u):
    seen[u] = True
    for v in graph[u]:
        if not seen[v]:
            dfs(v)
    order.append(u)


for i in range(1, n + 1):
    if not seen[i]:
        dfs(i)
seen = [False] * (n + 1)
count = 0
for u in reversed(order):
    if seen[u]:
        continue
    count += 1
    stack = [u]
    seen[u] = True
    while stack:
        x = stack.pop()
        for v in rev[x]:
            if not seen[v]:
                seen[v] = True
                stack.append(v)
print(count)
