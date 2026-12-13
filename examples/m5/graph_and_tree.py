"""A search tree and a graph walk in one run: both have to stay on screen."""
from collections import deque

from algoverse import trace


class Node:
    def __init__(self, val):
        self.val, self.left, self.right = val, None, None


def insert(root, val):
    if root is None:
        return Node(val)
    if val < root.val:
        root.left = insert(root.left, val)
    else:
        root.right = insert(root.right, val)
    return root


@trace
def run(values, graph, start):
    root = None
    for v in values:
        root = insert(root, v)
    seen, q, order = {start}, deque([start]), []
    while q:
        u = q.popleft()
        order.append(u)
        for w in graph[u]:
            if w not in seen:
                seen.add(w)
                q.append(w)
    return order
