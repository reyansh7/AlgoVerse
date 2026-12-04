import sys

n, r = map(int, sys.stdin.read().split())
if r > n - r:
    r = n - r
value = 1
for i in range(r):
    value = value * (n - i) // (i + 1)
print(value)
