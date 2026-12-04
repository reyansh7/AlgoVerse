import sys
from collections import deque

lines = [line.rstrip("\n") for line in sys.stdin.read().splitlines() if line.strip()]
rows, cols = map(int, lines[0].split())
grid = lines[1:1 + rows]
start = end = None
for r in range(rows):
    for c in range(cols):
        if grid[r][c] == "S":
            start = (r, c)
        elif grid[r][c] == "E":
            end = (r, c)
queue = deque([(*start, 0)])
seen = {start}
answer = -1
while queue:
    r, c, d = queue.popleft()
    if (r, c) == end:
        answer = d
        break
    for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        nr, nc = r + dr, c + dc
        if 0 <= nr < rows and 0 <= nc < cols and grid[nr][nc] != "#" and (nr, nc) not in seen:
            seen.add((nr, nc))
            queue.append((nr, nc, d + 1))
print(answer)
