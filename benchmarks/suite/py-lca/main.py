import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, q = next(it), next(it)
parent = [0] * (n + 1)
depth = [0] * (n + 1)
for _ in range(n - 1):
    u, v = next(it), next(it)
    parent[v] = u
    depth[v] = depth[u] + 1


def lca(a, b):
    while depth[a] > depth[b]:
        a = parent[a]
    while depth[b] > depth[a]:
        b = parent[b]
    while a != b:
        a = parent[a]
        b = parent[b]
    return a


for _ in range(q):
    print(lca(next(it), next(it)))
