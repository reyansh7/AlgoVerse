import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, cap = next(it), next(it)
weights = []
values = []
for _ in range(n):
    weights.append(next(it))
    values.append(next(it))
best = [0] * (cap + 1)
for i in range(n):
    w = weights[i]
    for c in range(cap, w - 1, -1):
        cand = best[c - w] + values[i]
        if cand > best[c]:
            best[c] = cand
print(best[cap])
