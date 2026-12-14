import sys
import heapq
data = list(map(int, sys.stdin.read().split()))
k = data[0]
a = data[2:]
heap = a[:k]
heapq.heapify(heap)
for x in a[k:]:
    if x > heap[0]:
        heapq.heapreplace(heap, x)
print(heap[0])
