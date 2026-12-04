import sys
a = list(map(int, sys.stdin.read().split()[1:]))
def depth(i):
    if i >= len(a) or a[i] < 0:
        return 0
    return 1 + max(depth(2 * i + 1), depth(2 * i + 2))
print(depth(0))
