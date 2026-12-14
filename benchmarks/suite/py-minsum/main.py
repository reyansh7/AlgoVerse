import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
rows, cols = next(it), next(it)
grid = [[next(it) for _ in range(cols)] for _ in range(rows)]
for c in range(1, cols):
    grid[0][c] += grid[0][c - 1]
for r in range(1, rows):
    grid[r][0] += grid[r - 1][0]
    for c in range(1, cols):
        grid[r][c] += grid[r - 1][c] if grid[r - 1][c] < grid[r][c - 1] else grid[r][c - 1]
print(grid[-1][-1])
