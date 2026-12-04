import sys
data = list(map(int, sys.stdin.read().split()))
n, m = data[0], data[1]
g = [[] for _ in range(n)]
it = iter(data[2:])
for _ in range(m):
    u, v = next(it), next(it)
    g[u].append(v)
    g[v].append(u)
seen = [False] * n
count = 0
for i in range(n):
    if seen[i]:
        continue
    count += 1
    stack = [i]
    seen[i] = True
    while stack:
        u = stack.pop()
        for v in g[u]:
            if not seen[v]:
                seen[v] = True
                stack.append(v)
print(count)
