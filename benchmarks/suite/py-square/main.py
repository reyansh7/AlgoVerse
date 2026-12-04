import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
rows, cols = map(int, lines[0].split())
grid = [list(map(int, lines[i + 1].split())) for i in range(rows)]
side = 0
for r in range(rows):
    for c in range(cols):
        if grid[r][c] and r and c:
            grid[r][c] = 1 + min(grid[r - 1][c], grid[r][c - 1], grid[r - 1][c - 1])
        if grid[r][c] > side:
            side = grid[r][c]
print(side * side)
