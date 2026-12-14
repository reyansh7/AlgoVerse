import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n, q = next(it), next(it)
bit = [0] * (n + 1)


def add(i, v):
    while i <= n:
        bit[i] += v
        i += i & -i


def pref(i):
    s = 0
    while i > 0:
        s += bit[i]
        i -= i & -i
    return s


out = []
for _ in range(q):
    kind = next(it)
    if kind == 1:
        add(next(it), next(it))
    else:
        out.append(str(pref(next(it))))
print("\n".join(out))
