import sys

data = list(map(int, sys.stdin.read().split()))
a = data[1:1 + data[0]]
reach = 0
ok = True
for i, step in enumerate(a):
    if i > reach:
        ok = False
        break
    if i + step > reach:
        reach = i + step
print(1 if ok else 0)
