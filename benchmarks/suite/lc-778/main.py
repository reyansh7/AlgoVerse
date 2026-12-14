import heapq
import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
rows, cols = next(it), next(it)
grid = [[next(it) for _ in range(cols)] for _ in range(rows)]
best = [[10**9] * cols for _ in range(rows)]
best[0][0] = grid[0][0]
heap = [(grid[0][0], 0, 0)]
while heap:
    time, r, c = heapq.heappop(heap)
    if time != best[r][c]:
        continue
    if r == rows - 1 and c == cols - 1:
        print(time)
        break
    for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        nr, nc = r + dr, c + dc
        if 0 <= nr < rows and 0 <= nc < cols:
            nxt = time if time > grid[nr][nc] else grid[nr][nc]
            if nxt < best[nr][nc]:
                best[nr][nc] = nxt
                heapq.heappush(heap, (nxt, nr, nc))
