import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n = next(it)
parent = list(range(n + 1))


def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


answer = None
for _ in range(n):
    u, v = next(it), next(it)
    ru, rv = find(u), find(v)
    if ru == rv:
        answer = (u, v)
    else:
        parent[ru] = rv
print(answer[0], answer[1])
