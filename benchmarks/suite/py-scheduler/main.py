import sys
from collections import Counter

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
tasks = lines[0].split()
gap = int(lines[1])
counts = Counter(tasks)
most = max(counts.values())
tied = sum(1 for value in counts.values() if value == most)
print(max(len(tasks), (most - 1) * (gap + 1) + tied))
