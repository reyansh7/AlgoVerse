import sys
lines = [line.split() for line in sys.stdin.read().splitlines() if line.strip()]
parent = {}
def find(x):
    parent.setdefault(x, x)
    while parent[x] != x:
        parent[x] = parent.get(parent[x], parent[x])
        x = parent[x]
    return x
for parts in lines:
    first = parts[1]
    parent.setdefault(first, first)
    for email in parts[2:]:
        parent[find(email)] = find(first)
roots = {find(parts[1]) for parts in lines}
print(len(roots))
