import sys

data = list(map(int, sys.stdin.read().split()))
target, n = data[0], data[1]
nums = data[2:2 + n]
seen = {0}
for num in nums:
    seen |= {value + num for value in seen}
print(1 if target in seen else 0)
