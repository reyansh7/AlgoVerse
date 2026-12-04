import sys
import heapq
a = [-x for x in map(int, sys.stdin.read().split()[1:])]
heapq.heapify(a)
while len(a) > 1:
    x = -heapq.heappop(a)
    y = -heapq.heappop(a)
    if x != y:
        heapq.heappush(a, -(x - y))
print(-a[0] if a else 0)
