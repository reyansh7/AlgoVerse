import sys
data = list(map(int, sys.stdin.read().split()))
n, m = data[0], data[1]
a = data[2:2 + n]
b = data[2 + n:2 + n + m]
merged = sorted(a + b)
t = len(merged)
if t % 2:
    print(merged[t // 2])
else:
    mid = (merged[t // 2 - 1] + merged[t // 2]) / 2
    print(int(mid) if mid == int(mid) else mid)
