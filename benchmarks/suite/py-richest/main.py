import sys
data = list(map(int, sys.stdin.read().split()))
rows, cols = data[0], data[1]
best = 0
for r in range(rows):
    total = sum(data[2 + r * cols:2 + (r + 1) * cols])
    if total > best:
        best = total
print(best)
