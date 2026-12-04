import sys
from collections import Counter

data = list(map(int, sys.stdin.read().split()))
count, parts = data[0], data[1]
values = data[2:]
huge = 10 ** 18
cost = [[0] * count for _ in range(count)]
for left in range(count):
    seen = Counter()
    pairs = 0
    for right in range(left, count):
        pairs += seen[values[right]]
        seen[values[right]] += 1
        cost[left][right] = pairs
best = [[huge] * (count + 1) for _ in range(parts + 1)]
best[0][0] = 0
for part in range(1, parts + 1):
    for end in range(part, count + 1):
        for start in range(part - 1, end):
            best[part][end] = min(best[part][end], best[part - 1][start] + cost[start][end - 1])
print(best[parts][count])
