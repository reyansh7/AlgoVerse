import sys
data = list(map(int, sys.stdin.read().split()))
n, m = data[0], data[1]
parent = list(range(n))
def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x
it = iter(data[2:])
ok = m == n - 1
for _ in range(m):
    u, v = next(it), next(it)
    ru, rv = find(u), find(v)
    if ru == rv:
        ok = False
    else:
        parent[ru] = rv
print(1 if ok and sum(find(i) == find(0) for i in range(n)) == n else 0)
