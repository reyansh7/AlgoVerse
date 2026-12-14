import sys

data = list(map(int, sys.stdin.read().split()))
n, k = data[0], data[1]
values = data[2:2 + n]
out = []
for i in range(n - k + 1):
    window = sorted(values[i:i + k])
    if k % 2:
        mid = window[k // 2]
    else:
        mid = (window[k // 2 - 1] + window[k // 2]) / 2
    out.append(str(int(mid)) if mid == int(mid) else str(mid))
print(*out)
