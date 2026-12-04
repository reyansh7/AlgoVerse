import sys
from collections import deque
data = list(map(int, sys.stdin.read().split()))
n = data[0]
board = data[1:]
target = n * n
dist = {1: 0}
q = deque([1])
ans = -1
while q:
    cur = q.popleft()
    if cur == target:
        ans = dist[cur]
        break
    for roll in range(1, 7):
        nxt = cur + roll
        if nxt > target:
            continue
        if board[nxt - 1] != -1:
            nxt = board[nxt - 1]
        if nxt not in dist:
            dist[nxt] = dist[cur] + 1
            q.append(nxt)
print(ans)
