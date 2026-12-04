import sys
data = list(map(int, sys.stdin.read().split()))
n, k = data[0], data[1]
a = data[2:2 + n]
k %= n
a = a[-k:] + a[:-k]
print(*a)
