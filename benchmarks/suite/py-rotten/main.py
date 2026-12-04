import sys
from collections import deque

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
rows, cols = next(it), next(it)
grid = [[next(it) for _ in range(cols)] for _ in range(rows)]
queue = deque()
fresh = 0
for r in range(rows):
    for c in range(cols):
        if grid[r][c] == 2:
            queue.append((r, c, 0))
        elif grid[r][c] == 1:
            fresh += 1
minutes = 0
while queue:
    r, c, d = queue.popleft()
    minutes = d
    for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        nr, nc = r + dr, c + dc
        if 0 <= nr < rows and 0 <= nc < cols and grid[nr][nc] == 1:
            grid[nr][nc] = 2
            fresh -= 1
            queue.append((nr, nc, d + 1))
print(minutes if fresh == 0 else -1)
