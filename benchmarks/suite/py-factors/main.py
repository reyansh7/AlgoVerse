import sys
n = int(sys.stdin.read().strip())
out = []
d = 2
while d * d <= n:
    while n % d == 0:
        out.append(d)
        n //= d
    d += 1
if n > 1:
    out.append(n)
print(*out)
