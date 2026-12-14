import sys

data = list(map(int, sys.stdin.read().split()))
a = data[1:1 + data[0]]
n = len(a)
candy = [1] * n
for i in range(1, n):
    if a[i] > a[i - 1]:
        candy[i] = candy[i - 1] + 1
for i in range(n - 2, -1, -1):
    if a[i] > a[i + 1] and candy[i] <= candy[i + 1]:
        candy[i] = candy[i + 1] + 1
print(sum(candy))
