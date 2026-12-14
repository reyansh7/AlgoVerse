import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
graph = [[] for _ in range(n + 1)]
for _ in range(m):
    u, v = next(it), next(it)
    graph[u].append(v)
    graph[v].append(u)
color = [0] * (n + 1)
ok = True
for start in range(1, n + 1):
    if color[start]:
        continue
    color[start] = 1
    stack = [start]
    while stack and ok:
        u = stack.pop()
        for v in graph[u]:
            if color[v] == color[u]:
                ok = False
            elif color[v] == 0:
                color[v] = -color[u]
                stack.append(v)
print(1 if ok else 0)
