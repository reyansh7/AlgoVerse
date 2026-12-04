import sys
a = list(map(int, sys.stdin.read().split()[1:]))
total = sum(a)
if total % 2:
    print(0)
    raise SystemExit
target = total // 2
seen = {0}
for x in a:
    seen |= {v + x for v in seen if v + x <= target}
print(1 if target in seen else 0)
