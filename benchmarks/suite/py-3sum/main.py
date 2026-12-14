import sys
a = sorted(map(int, sys.stdin.read().split()[1:]))
n = len(a)
found = set()
for i in range(n):
    lo, hi = i + 1, n - 1
    while lo < hi:
        s = a[i] + a[lo] + a[hi]
        if s == 0:
            found.add((a[i], a[lo], a[hi]))
            lo += 1
            hi -= 1
        elif s < 0:
            lo += 1
        else:
            hi -= 1
print(len(found))
