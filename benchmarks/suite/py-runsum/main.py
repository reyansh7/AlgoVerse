import sys
a = list(map(int, sys.stdin.read().split()[1:]))
s = 0
out = []
for x in a:
    s += x
    out.append(s)
print(*out)
