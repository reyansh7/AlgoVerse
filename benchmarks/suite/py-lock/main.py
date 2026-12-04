import sys
from collections import deque

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
dead = set(lines[0].split())
target = lines[1]
if "0000" in dead:
    print(-1)
    raise SystemExit
queue = deque([("0000", 0)])
seen = set(dead)
seen.add("0000")
answer = -1
while queue:
    state, dist = queue.popleft()
    if state == target:
        answer = dist
        break
    digits = list(state)
    for i in range(4):
        for delta in (1, -1):
            nxt = digits[:]
            nxt[i] = str((int(nxt[i]) + delta) % 10)
            word = "".join(nxt)
            if word not in seen:
                seen.add(word)
                queue.append((word, dist + 1))
print(answer)
