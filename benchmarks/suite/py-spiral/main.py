import sys
data = list(map(int, sys.stdin.read().split()))
rows, cols = data[0], data[1]
grid = [data[2 + r * cols:2 + (r + 1) * cols] for r in range(rows)]
out = []
top, bot, left, right = 0, rows - 1, 0, cols - 1
while top <= bot and left <= right:
    for c in range(left, right + 1):
        out.append(grid[top][c])
    top += 1
    for r in range(top, bot + 1):
        out.append(grid[r][right])
    right -= 1
    if top <= bot:
        for c in range(right, left - 1, -1):
            out.append(grid[bot][c])
        bot -= 1
    if left <= right:
        for r in range(bot, top - 1, -1):
            out.append(grid[r][left])
        left += 1
print(*out)
