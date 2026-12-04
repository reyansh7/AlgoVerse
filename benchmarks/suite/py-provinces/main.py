import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
grid = [data[1 + r * n:1 + (r + 1) * n] for r in range(n)]
seen = [False] * n


def walk(start):
    stack = [start]
    seen[start] = True
    while stack:
        u = stack.pop()
        for v in range(n):
            if grid[u][v] and not seen[v]:
                seen[v] = True
                stack.append(v)


count = 0
for i in range(n):
    if not seen[i]:
        walk(i)
        count += 1
print(count)
