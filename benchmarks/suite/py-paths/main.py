import sys

m, n = map(int, sys.stdin.read().split())
row = [1] * n
for _ in range(1, m):
    for c in range(1, n):
        row[c] += row[c - 1]
print(row[-1])
