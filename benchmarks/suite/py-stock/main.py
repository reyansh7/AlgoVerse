import sys

data = list(map(int, sys.stdin.read().split()))
prices = data[1:1 + data[0]]
best = 0
low = prices[0]
for price in prices:
    if price < low:
        low = price
    if price - low > best:
        best = price - low
print(best)
