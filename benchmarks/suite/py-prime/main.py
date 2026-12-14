import sys
n = int(sys.stdin.read().strip())
ok = n > 1
d = 2
while d * d <= n:
    if n % d == 0:
        ok = False
        break
    d += 1
print(1 if ok else 0)
