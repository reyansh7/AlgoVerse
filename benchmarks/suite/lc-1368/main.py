import sys
from collections import deque

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
rows, cols = next(it), next(it)
grid = [[next(it) for _ in range(cols)] for _ in range(rows)]
dirs = ((0, 1), (0, -1), (1, 0), (-1, 0))
cost = [[10**9] * cols for _ in range(rows)]
cost[0][0] = 0
queue = deque([(0, 0)])
while queue:
    r, c = queue.popleft()
    for i, (dr, dc) in enumerate(dirs, start=1):
        nr, nc = r + dr, c + dc
        if not (0 <= nr < rows and 0 <= nc < cols):
            continue
        step = 0 if grid[r][c] == i else 1
        nxt = cost[r][c] + step
        if nxt < cost[nr][nc]:
            cost[nr][nc] = nxt
            if step == 0:
                queue.appendleft((nr, nc))
            else:
                queue.append((nr, nc))
print(cost[rows - 1][cols - 1])
