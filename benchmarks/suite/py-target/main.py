import sys
data = list(map(int, sys.stdin.read().split()))
target = data[0]
a = data[2:]
ways = {0: 1}
for x in a:
    nxt = {}
    for s, c in ways.items():
        nxt[s + x] = nxt.get(s + x, 0) + c
        nxt[s - x] = nxt.get(s - x, 0) + c
    ways = nxt
print(ways.get(target, 0))
