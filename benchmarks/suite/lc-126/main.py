import sys
from collections import defaultdict, deque

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
begin, end = lines[0].split()
words = set(lines[1:])
if end not in words:
    print()
    raise SystemExit
parents = defaultdict(list)
queue = deque([begin])
seen = {begin}
found = False
while queue and not found:
    layer = set()
    for _ in range(len(queue)):
        word = queue.popleft()
        for i in range(len(word)):
            for ch in "abcdefghijklmnopqrstuvwxyz":
                nxt = word[:i] + ch + word[i + 1:]
                if nxt not in words or nxt in seen:
                    continue
                parents[nxt].append(word)
                if nxt not in layer:
                    layer.add(nxt)
                    queue.append(nxt)
                if nxt == end:
                    found = True
    seen |= layer
paths = []


def build(word, path):
    if word == begin:
        paths.append([begin] + path[::-1])
        return
    for prev in parents[word]:
        build(prev, path + [word])


if found:
    build(end, [])
for path in sorted(paths):
    print(" ".join(path))
