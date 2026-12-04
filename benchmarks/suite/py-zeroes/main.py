import sys
data = list(map(int, sys.stdin.read().split()))
rows, cols = data[0], data[1]
grid = [data[2 + r * cols:2 + (r + 1) * cols] for r in range(rows)]
zr = set()
zc = set()
for r in range(rows):
    for c in range(cols):
        if grid[r][c] == 0:
            zr.add(r)
            zc.add(c)
for r in range(rows):
    for c in range(cols):
        if r in zr or c in zc:
            grid[r][c] = 0
    print(*grid[r])
