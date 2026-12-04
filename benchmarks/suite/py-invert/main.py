import sys
a = list(map(int, sys.stdin.read().split()[1:]))
def walk(i, out):
    if i >= len(a) or a[i] < 0:
        return
    walk(2 * i + 2, out)
    out.append(a[i])
    walk(2 * i + 1, out)
out = []
walk(0, out)
print(*out)
