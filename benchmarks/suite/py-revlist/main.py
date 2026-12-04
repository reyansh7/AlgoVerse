import sys
print(*reversed(list(map(int, sys.stdin.read().split()[1:]))))
