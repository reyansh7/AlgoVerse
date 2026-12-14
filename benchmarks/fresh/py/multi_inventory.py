import heapq
from collections import deque


class Item:
    def __init__(self, name, qty, price):
        self.name, self.qty, self.price = name, qty, price


stock = {}
for n, q, p in [("pen", 10, 2), ("book", 3, 15), ("lamp", 1, 30), ("cup", 6, 5)]:
    stock[n] = Item(n, q, p)

orders = deque([("pen", 4), ("lamp", 2), ("book", 3), ("cup", 1)])
failed = []
while orders:
    name, q = orders.popleft()
    it = stock[name]
    if it.qty >= q:
        it.qty -= q
    else:
        failed.append(name)
print("failed:", failed)
heap = [(it.qty * it.price, it.name) for it in stock.values()]
heapq.heapify(heap)
while heap:
    print(heapq.heappop(heap))
