import sys
a = list(map(int, sys.stdin.read().split()[1:]))
for i in range(len(a)):
    j = min(range(i, len(a)), key=a.__getitem__)
    a[i], a[j] = a[j], a[i]
print(*a)
