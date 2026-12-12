import sys
from collections import deque


class Node:
    def __init__(self, v, l=None, r=None):
        self.v, self.l, self.r = v, l, r


def height(n):
    if n is None:
        return 0
    return 1 + max(height(n.l), height(n.r))


def level_order(root):
    q = deque([root])
    levels = []
    while q:
        row = []
        for _ in range(len(q)):
            n = q.popleft()
            row.append(n.v)
            if n.l:
                q.append(n.l)
            if n.r:
                q.append(n.r)
        levels.append(row)
    return levels


tree = Node(1, Node(2, Node(4), Node(5, Node(8))), Node(3, None, Node(6)))
print("height", height(tree))
print(level_order(tree))
if height(tree) > 3:
    print("tree too tall")
    sys.exit(3)
