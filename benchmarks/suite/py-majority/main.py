import sys
data = list(map(int, sys.stdin.read().split()))
a = data[1:]
cand = None
count = 0
for x in a:
    if count == 0:
        cand = x
    count += 1 if x == cand else -1
print(cand)
