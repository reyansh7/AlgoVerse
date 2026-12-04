import sys
a = list(map(int, sys.stdin.read().split()[1:]))
if not a:
    print(0)
    raise SystemExit
hi = max(a)
gain = [0] * (hi + 1)
for x in a:
    gain[x] += x
take = skip = 0
for x in gain:
    take, skip = skip + x, take if take > skip else skip
print(take if take > skip else skip)
