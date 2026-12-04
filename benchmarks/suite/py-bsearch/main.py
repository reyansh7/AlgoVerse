import sys

data = list(map(int, sys.stdin.read().split()))
n, target = data[0], data[1]
a = data[2:2 + n]
lo, hi = 0, n - 1
found = -1
while lo <= hi:
    mid = (lo + hi) // 2
    if a[mid] == target:
        found = mid
        break
    if a[mid] < target:
        lo = mid + 1
    else:
        hi = mid - 1
print(found)
