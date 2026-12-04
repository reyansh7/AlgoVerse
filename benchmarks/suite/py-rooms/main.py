import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n = next(it)
events = []
for _ in range(n):
    events.append((next(it), 1))
    events.append((next(it), -1))
events.sort()
cur = best = 0
for _, delta in events:
    cur += delta
    if cur > best:
        best = cur
print(best)
