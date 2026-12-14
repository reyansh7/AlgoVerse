import sys

data = list(map(int, sys.stdin.read().split()))
a = data[1:1 + data[0]]
jumps = cur_end = farthest = 0
for i in range(len(a) - 1):
    if i + a[i] > farthest:
        farthest = i + a[i]
    if i == cur_end:
        jumps += 1
        cur_end = farthest
print(jumps)
