import sys
from collections import defaultdict, deque
lines = [line.split() for line in sys.stdin.read().splitlines() if line.strip()]
g = defaultdict(list)
for parts in lines[:-1]:
    a, b, value = parts[0], parts[1], float(parts[2])
    g[a].append((b, value))
    g[b].append((a, 1 / value))
src, dst = lines[-1]
q = deque([(src, 1.0)])
seen = {src}
ans = -1.0
while q:
    node, cur = q.popleft()
    if node == dst:
        ans = cur
        break
    for nxt, factor in g[node]:
        if nxt not in seen:
            seen.add(nxt)
            q.append((nxt, cur * factor))
print(int(ans) if ans == int(ans) else ans)
