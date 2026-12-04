import sys
data = list(map(int, sys.stdin.read().split()))
a = data[1:]
out = [1] * len(a)
left = 1
for i, x in enumerate(a):
    out[i] = left
    left *= x
right = 1
for i in range(len(a) - 1, -1, -1):
    out[i] *= right
    right *= a[i]
print(*out)
