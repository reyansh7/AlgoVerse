import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
price = data[1:1 + n]
best = [0] * (n + 1)
for length in range(1, n + 1):
    for cut in range(1, length + 1):
        cand = price[cut - 1] + best[length - cut]
        if cand > best[length]:
            best[length] = cand
print(best[n])
