import sys
n = int(sys.stdin.read().strip())
steps = 0
while n:
    if n % 2:
        n -= 1
    else:
        n //= 2
    steps += 1
print(steps)
