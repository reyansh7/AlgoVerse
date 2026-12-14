import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
h = data[1:1 + n]
left = [0] * n
right = [0] * n
for i in range(1, n):
    left[i] = left[i - 1] if left[i - 1] > h[i - 1] else h[i - 1]
for i in range(n - 2, -1, -1):
    right[i] = right[i + 1] if right[i + 1] > h[i + 1] else h[i + 1]
water = 0
for i in range(n):
    level = left[i] if left[i] < right[i] else right[i]
    if level > h[i]:
        water += level - h[i]
print(water)
