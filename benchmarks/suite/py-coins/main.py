import sys

data = list(map(int, sys.stdin.read().split()))
amount, n = data[0], data[1]
coins = data[2:2 + n]
best = [10**9] * (amount + 1)
best[0] = 0
for coin in coins:
    for value in range(coin, amount + 1):
        if best[value - coin] + 1 < best[value]:
            best[value] = best[value - coin] + 1
print(-1 if best[amount] >= 10**9 else best[amount])
