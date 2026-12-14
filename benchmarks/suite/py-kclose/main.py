import sys
data = list(map(int, sys.stdin.read().split()))
k = data[0]
pts = list(zip(data[1::2], data[2::2]))
pts.sort(key=lambda p: p[0] * p[0] + p[1] * p[1])
x, y = pts[k - 1]
print(x, y)
