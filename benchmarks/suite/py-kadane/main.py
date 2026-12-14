import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
a = data[1:1 + n]
best = cur = a[0]
for x in a[1:]:
    cur = x if cur + x < x else cur + x
    if cur > best:
        best = cur
print(best)
