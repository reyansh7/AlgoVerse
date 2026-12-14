import sys

a, b = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
prev = list(range(len(b) + 1))
for i, ca in enumerate(a, start=1):
    cur = [i]
    for j, cb in enumerate(b, start=1):
        cost = prev[j - 1] if ca == cb else prev[j - 1] + 1
        cur.append(min(cost, prev[j] + 1, cur[-1] + 1))
    prev = cur
print(prev[-1])
