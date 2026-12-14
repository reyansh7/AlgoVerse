import sys
x = 0
for v in map(int, sys.stdin.read().split()[1:]):
    x ^= v
print(x)
