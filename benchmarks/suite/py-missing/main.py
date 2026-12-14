import sys
a = list(map(int, sys.stdin.read().split()[1:]))
n = len(a)
print(n * (n + 1) // 2 - sum(a))
