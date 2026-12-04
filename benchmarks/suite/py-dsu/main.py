import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, q = next(it), next(it)
parent = list(range(n + 1))


def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


out = []
for _ in range(q):
    kind, a, b = next(it), next(it), next(it)
    if kind == 1:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb
    else:
        out.append("1" if find(a) == find(b) else "0")
print("\n".join(out))
