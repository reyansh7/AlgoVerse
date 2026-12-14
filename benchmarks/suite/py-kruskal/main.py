import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, m = next(it), next(it)
edges = []
for _ in range(m):
    u, v, w = next(it), next(it), next(it)
    edges.append((w, u, v))
edges.sort()
parent = list(range(n + 1))


def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


total = 0
for w, u, v in edges:
    ru, rv = find(u), find(v)
    if ru != rv:
        parent[ru] = rv
        total += w
print(total)
