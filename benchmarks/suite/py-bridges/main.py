import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
graph = [[] for _ in range(n + 1)]
for _ in range(m):
    u, v = next(it), next(it)
    graph[u].append(v)
    graph[v].append(u)
tin = [-1] * (n + 1)
low = [0] * (n + 1)
timer = 0
bridges = 0


def dfs(u, parent):
    global timer, bridges
    tin[u] = low[u] = timer
    timer += 1
    for v in graph[u]:
        if v == parent:
            continue
        if tin[v] >= 0:
            if tin[v] < low[u]:
                low[u] = tin[v]
        else:
            dfs(v, u)
            if low[v] < low[u]:
                low[u] = low[v]
            if low[v] > tin[u]:
                bridges += 1


for i in range(1, n + 1):
    if tin[i] < 0:
        dfs(i, 0)
print(bridges)
