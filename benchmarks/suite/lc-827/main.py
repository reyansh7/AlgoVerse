import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
rows, cols = next(it), next(it)
grid = [[next(it) for _ in range(cols)] for _ in range(rows)]
comp = [[-1] * cols for _ in range(rows)]
sizes = []


def paint(sr, sc, cid):
    stack = [(sr, sc)]
    comp[sr][sc] = cid
    count = 0
    while stack:
        r, c = stack.pop()
        count += 1
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nr, nc = r + dr, c + dc
            if 0 <= nr < rows and 0 <= nc < cols and grid[nr][nc] == 1 and comp[nr][nc] < 0:
                comp[nr][nc] = cid
                stack.append((nr, nc))
    return count


for r in range(rows):
    for c in range(cols):
        if grid[r][c] == 1 and comp[r][c] < 0:
            sizes.append(paint(r, c, len(sizes)))
best = max(sizes) if sizes else 0
for r in range(rows):
    for c in range(cols):
        if grid[r][c]:
            continue
        seen = set()
        total = 1
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nr, nc = r + dr, c + dc
            if 0 <= nr < rows and 0 <= nc < cols and comp[nr][nc] >= 0 and comp[nr][nc] not in seen:
                seen.add(comp[nr][nc])
                total += sizes[comp[nr][nc]]
        if total > best:
            best = total
print(best)
