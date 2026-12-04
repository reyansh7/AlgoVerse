import sys
a = list(map(int, sys.stdin.read().split()[1:]))
best = 0
def height(i):
    global best
    if i >= len(a) or a[i] < 0:
        return 0
    left, right = height(2 * i + 1), height(2 * i + 2)
    if left + right > best:
        best = left + right
    return 1 + (left if left > right else right)
height(0)
print(best)
