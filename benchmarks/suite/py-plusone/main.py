import sys
a = list(map(int, sys.stdin.read().split()[1:]))
i = len(a) - 1
while i >= 0 and a[i] == 9:
    a[i] = 0
    i -= 1
if i < 0:
    a.insert(0, 1)
else:
    a[i] += 1
print(*a)
