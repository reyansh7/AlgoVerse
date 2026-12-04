import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, q = next(it), next(it)
base = 1
while base < n:
    base *= 2
seg = [0] * (2 * base)
for i in range(n):
    seg[base + i] = next(it)
for i in range(base - 1, 0, -1):
    seg[i] = seg[2 * i] + seg[2 * i + 1]


def add(index, value):
    p = base + index - 1
    seg[p] += value
    p //= 2
    while p:
        seg[p] = seg[2 * p] + seg[2 * p + 1]
        p //= 2


def query(left, right):
    left = base + left - 1
    right = base + right - 1
    total = 0
    while left <= right:
        if left % 2 == 1:
            total += seg[left]
            left += 1
        if right % 2 == 0:
            total += seg[right]
            right -= 1
        left //= 2
        right //= 2
    return total


out = []
for _ in range(q):
    kind = next(it)
    if kind == 1:
        add(next(it), next(it))
    else:
        out.append(str(query(next(it), next(it))))
print("\n".join(out))
