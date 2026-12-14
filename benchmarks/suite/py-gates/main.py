import sys
from collections import deque
data = list(map(int, sys.stdin.read().split()))
rows, cols = data[0], data[1]
grid = [data[2 + r * cols:2 + (r + 1) * cols] for r in range(rows)]
q = deque()
for r in range(rows):
    for c in range(cols):
        if grid[r][c] == 0:
            q.append((r, c))
while q:
    r, c = q.popleft()
    for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        nr, nc = r + dr, c + dc
        if 0 <= nr < rows and 0 <= nc < cols and grid[nr][nc] == -2:
            grid[nr][nc] = grid[r][c] + 1
            q.append((nr, nc))
for row in grid:
    print(*row)
