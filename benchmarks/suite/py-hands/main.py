import sys
from collections import Counter
data = list(map(int, sys.stdin.read().split()))
group = data[0]
hand = data[2:]
count = Counter(hand)
ok = True
for start in sorted(count):
    need = count[start]
    if need == 0:
        continue
    for j in range(group):
        if count[start + j] < need:
            ok = False
        count[start + j] -= need
print(1 if ok else 0)
