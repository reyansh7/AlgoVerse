import sys
n = int(sys.stdin.read().strip())
seen = set()
while n != 1 and n not in seen:
    seen.add(n)
    n = sum(int(ch) * int(ch) for ch in str(n))
print(1 if n == 1 else 0)
