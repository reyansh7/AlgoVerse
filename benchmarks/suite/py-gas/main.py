import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
gas = data[1:1 + n]
cost = data[1 + n:1 + 2 * n]
tank = total = start = 0
for i in range(n):
    gain = gas[i] - cost[i]
    tank += gain
    total += gain
    if tank < 0:
        start = i + 1
        tank = 0
print(start if total >= 0 else -1)
