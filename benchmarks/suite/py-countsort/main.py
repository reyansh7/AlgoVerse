import sys
a = list(map(int, sys.stdin.read().split()[1:]))
count = [0] * (max(a) + 1)
for x in a:
    count[x] += 1
out = []
for value, times in enumerate(count):
    out.extend([value] * times)
print(*out)
