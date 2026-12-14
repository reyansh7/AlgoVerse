import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
rows, cols = next(it), next(it)
grid = [[next(it) for _ in range(cols)] for _ in range(rows)]
for r in range(1, rows):
    for c in range(cols):
        best = grid[r - 1][c]
        if c:
            best = min(best, grid[r - 1][c - 1])
        if c + 1 < cols:
            best = min(best, grid[r - 1][c + 1])
        grid[r][c] += best
print(min(grid[-1]))
