import sys
jewels, stones = sys.stdin.read().split()
print(sum(ch in set(jewels) for ch in stones))
