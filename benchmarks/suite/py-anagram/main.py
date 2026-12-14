import sys
a, b = sys.stdin.read().split()
print(1 if sorted(a) == sorted(b) else 0)
