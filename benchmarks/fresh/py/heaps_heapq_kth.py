import heapq


def kth_largest(nums, k):
    h = []
    for x in nums:
        heapq.heappush(h, x)
        if len(h) > k:
            heapq.heappop(h)
    return h[0]


data = [12, 3, 17, 8, 25, 1, 9, 14]
for k in (1, 3, 5):
    print(k, kth_largest(data, k))
h2 = list(data)
heapq.heapify(h2)
print([heapq.heappop(h2) for _ in range(4)])
