import sys

base, exp, mod = map(int, sys.stdin.read().split())
result = 1
base %= mod
while exp:
    if exp & 1:
        result = result * base % mod
    base = base * base % mod
    exp >>= 1
print(result)
