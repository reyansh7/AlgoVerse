import heapq
import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
count = next(it)
events = []
for _ in range(count):
    left, right, height = next(it), next(it), next(it)
    events.append((left, -height, right))
    events.append((right, 0, 0))
events.sort()
live = [(0, 10**18)]
points = []
previous = 0
i = 0
while i < len(events):
    x = events[i][0]
    while i < len(events) and events[i][0] == x:
        _, neg, right = events[i]
        if neg:
            heapq.heappush(live, (neg, right))
        i += 1
    while live and live[0][1] <= x:
        heapq.heappop(live)
    height = -live[0][0]
    if height != previous:
        points.append(f"{x} {height}")
        previous = height
print("\n".join(points))
