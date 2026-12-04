import heapq
import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
values = data[1:1 + n]
heapq.heapify(values)
print(*(heapq.heappop(values) for _ in range(n)))
