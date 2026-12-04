import sys
data = list(map(int, sys.stdin.read().split()))
n, q = data[0], data[1]
a = data[2:2 + n]
pref = [0]
for x in a:
    pref.append(pref[-1] + x)
it = iter(data[2 + n:])
out = []
for _ in range(q):
    left, right = next(it), next(it)
    out.append(str(pref[right] - pref[left - 1]))
print("\n".join(out))
