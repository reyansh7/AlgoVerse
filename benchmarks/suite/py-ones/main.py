import sys
data = list(map(int, sys.stdin.read().split()))
k = data[0]
a = data[2:]
left = zeros = best = 0
for right, bit in enumerate(a):
    zeros += bit == 0
    while zeros > k:
        zeros -= a[left] == 0
        left += 1
    if right - left + 1 > best:
        best = right - left + 1
print(best)
