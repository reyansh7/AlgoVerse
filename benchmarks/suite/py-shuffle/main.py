import sys
data = list(map(int, sys.stdin.read().split()))
n = data[0]
a = data[1:]
half = len(a) // 2
out = []
for i in range(half):
    out.append(a[i])
    out.append(a[i + half])
print(*out)
