import sys
data = list(map(int, sys.stdin.read().split()))
target = data[0]
a = data[2:]
seen = {}
for i, x in enumerate(a):
    if target - x in seen:
        print(seen[target - x], i)
        break
    seen[x] = i
