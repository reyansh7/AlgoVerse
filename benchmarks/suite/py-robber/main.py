import sys

data = list(map(int, sys.stdin.read().split()))
a = data[1:1 + data[0]]
prev = cur = 0
for x in a:
    prev, cur = cur, cur if cur > prev + x else prev + x
print(cur)
