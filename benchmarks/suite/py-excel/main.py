import sys
n = int(sys.stdin.read().strip())
out = []
while n:
    n -= 1
    out.append(chr(ord("A") + n % 26))
    n //= 26
print("".join(reversed(out)))
