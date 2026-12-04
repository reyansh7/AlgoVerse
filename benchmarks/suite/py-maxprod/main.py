import sys
a = list(map(int, sys.stdin.read().split()[1:]))
best = cur_max = cur_min = a[0]
for x in a[1:]:
    cur_max, cur_min = max(x, cur_max * x, cur_min * x), min(x, cur_max * x, cur_min * x)
    if cur_max > best:
        best = cur_max
print(best)
