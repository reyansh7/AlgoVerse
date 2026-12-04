import sys
from collections import deque
data = list(map(int, sys.stdin.read().split()))
rows, cols = data[0], data[1]
grid = [data[2 + r * cols:2 + (r + 1) * cols] for r in range(rows)]
seen = [[False] * cols for _ in range(rows)]
q = deque()
found = False
for r in range(rows):
    for c in range(cols):
        if grid[r][c] == 1:
            stack = [(r, c)]
            seen[r][c] = True
            while stack:
                x, y = stack.pop()
                q.append((x, y))
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < rows and 0 <= ny < cols and grid[nx][ny] == 1 and not seen[nx][ny]:
                        seen[nx][ny] = True
                        stack.append((nx, ny))
            found = True
            break
    if found:
        break
dist = 0
hit = False
while q and not hit:
    for _ in range(len(q)):
        r, c = q.popleft()
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nr, nc = r + dr, c + dc
            if not (0 <= nr < rows and 0 <= nc < cols) or seen[nr][nc]:
                continue
            if grid[nr][nc] == 1:
                hit = True
                break
            seen[nr][nc] = True
            q.append((nr, nc))
        if hit:
            break
    if not hit:
        dist += 1
print(dist)
