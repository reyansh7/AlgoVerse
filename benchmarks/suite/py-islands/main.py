import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
rows, cols = map(int, lines[0].split())
grid = [list(lines[i + 1]) for i in range(rows)]
seen = [[False] * cols for _ in range(rows)]


def flood(sr, sc):
    stack = [(sr, sc)]
    seen[sr][sc] = True
    while stack:
        r, c = stack.pop()
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nr, nc = r + dr, c + dc
            if 0 <= nr < rows and 0 <= nc < cols and not seen[nr][nc] and grid[nr][nc] == "1":
                seen[nr][nc] = True
                stack.append((nr, nc))


count = 0
for r in range(rows):
    for c in range(cols):
        if grid[r][c] == "1" and not seen[r][c]:
            flood(r, c)
            count += 1
print(count)
