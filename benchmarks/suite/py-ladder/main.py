import sys
from collections import deque

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
begin, end = lines[0].split()
words = set(lines[1:])
queue = deque([(begin, 1)])
seen = {begin}
answer = 0
while queue:
    word, dist = queue.popleft()
    if word == end:
        answer = dist
        break
    for i in range(len(word)):
        for ch in "abcdefghijklmnopqrstuvwxyz":
            nxt = word[:i] + ch + word[i + 1:]
            if nxt in words and nxt not in seen:
                seen.add(nxt)
                queue.append((nxt, dist + 1))
print(answer)
