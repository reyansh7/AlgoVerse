import sys
from collections import deque

lines = [line.split() for line in sys.stdin.read().splitlines() if line.strip()]
n = int(lines[0][0])
graph = [[int(x) for x in row] for row in lines[1:1 + n]]
full = (1 << n) - 1
queue = deque((i, 1 << i, 0) for i in range(n))
seen = {(i, 1 << i) for i in range(n)}
answer = 0
while queue:
    node, mask, dist = queue.popleft()
    if mask == full:
        answer = dist
        break
    for nxt in graph[node]:
        nmask = mask | (1 << nxt)
        state = (nxt, nmask)
        if state not in seen:
            seen.add(state)
            queue.append((nxt, nmask, dist + 1))
print(answer)
