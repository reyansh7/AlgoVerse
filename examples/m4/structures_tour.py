"""M4 example: three structures in one run, for recognition tests and Studio scenes.

Nothing here is named to help the recogniser; the tests also run an
automatically renamed copy (every identifier replaced) and expect the same
recognition.
"""

from algoverse import trace


class MinHeap:
    def __init__(self):
        self.items = []

    def add(self, value):
        self.items.append(value)
        i = len(self.items) - 1
        while i > 0:
            parent = (i - 1) // 2
            if self.items[i] < self.items[parent]:
                self.items[i], self.items[parent] = self.items[parent], self.items[i]
                i = parent
            else:
                break

    def take(self):
        last = self.items.pop()
        if not self.items:
            return last
        top = self.items[0]
        self.items[0] = last
        i = 0
        n = len(self.items)
        while True:
            left, right, small = 2 * i + 1, 2 * i + 2, i
            if left < n and self.items[left] < self.items[small]:
                small = left
            if right < n and self.items[right] < self.items[small]:
                small = right
            if small == i:
                return top
            self.items[i], self.items[small] = self.items[small], self.items[i]
            i = small


class Node:
    def __init__(self, value):
        self.value = value
        self.next = None


@trace
def tour(values):
    heap = MinHeap()
    for v in values:
        heap.add(v)
    ordered = [heap.take() for _ in range(len(values))]

    head = None
    for v in ordered:
        node = Node(v)
        node.next = head
        head = node

    pending = []
    for v in ordered[:4]:
        pending.append(v)
    undone = [pending.pop(), pending.pop()]
    return ordered, head.value, undone


if __name__ == "__main__":
    print(tour([9, 4, 7, 1, 8, 2, 6, 3]))
