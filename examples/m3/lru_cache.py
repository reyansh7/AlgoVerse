"""M3 example: a small LRU cache written as a plain Python class.

The state lives in attributes (``self.order``, ``self.store``, counters), so
the recording has to reconstruct ``obj.attr = value`` and containers held in
attributes. Algoverse reads the instance ``__dict__`` without calling any of
your code and keeps only a weak reference to the object.
"""

from algoverse import trace


class LRUCache:
    def __init__(self, capacity):
        self.capacity = capacity
        self.order = []
        self.store = {}
        self.hits = 0
        self.misses = 0

    def get(self, key):
        if key in self.store:
            self.hits += 1
            self.order.remove(key)
            self.order.append(key)
            return self.store[key]
        self.misses += 1
        return None

    def put(self, key, value):
        if key in self.store:
            self.order.remove(key)
        elif len(self.order) == self.capacity:
            oldest = self.order.pop(0)
            del self.store[oldest]
        self.store[key] = value
        self.order.append(key)


@trace
def serve(requests, capacity=3):
    cache = LRUCache(capacity)
    for key in requests:
        if cache.get(key) is None:
            cache.put(key, key.upper())
    return cache


if __name__ == "__main__":
    c = serve(["a", "b", "a", "c", "d", "b", "e", "a"])
    print(f"hits={c.hits} misses={c.misses} order={c.order}")
