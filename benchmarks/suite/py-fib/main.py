import sys
n = int(sys.stdin.read().strip())
a, b = 1, 1
for _ in range(n - 1):
    a, b = b, a + b
print(a)
