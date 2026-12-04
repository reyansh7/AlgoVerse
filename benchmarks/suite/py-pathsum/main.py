import sys
data = list(map(int, sys.stdin.read().split()))
target = data[0]
a = data[2:]
def ok(i, left):
    if i >= len(a) or a[i] < 0:
        return False
    left -= a[i]
    child = 2 * i + 1
    leaf = (child >= len(a) or a[child] < 0) and (child + 1 >= len(a) or a[child + 1] < 0)
    if leaf:
        return left == 0
    return ok(child, left) or ok(child + 1, left)
print(1 if ok(0, target) else 0)
