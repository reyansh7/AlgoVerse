"""M5 example: a singly linked list built, searched, edited and reversed.

Every change is an attribute write on plain objects; the engine draws the
chain from replayed state (allocate, link, pointer moves, unlink/release).
"""

from algoverse import trace


class Node:
    def __init__(self, value):
        self.value = value
        self.next = None


@trace
def edit_chain(values, drop):
    head = None
    tail = None
    for v in values:
        node = Node(v)
        if head is None:
            head = node
        else:
            tail.next = node
        tail = node

    # remove the first node holding `drop`
    prev, cur = None, head
    while cur is not None and cur.value != drop:
        prev, cur = cur, cur.next
    if cur is not None:
        if prev is None:
            head = cur.next
        else:
            prev.next = cur.next
        cur.next = None

    # reverse in place
    prev, cur = None, head
    while cur is not None:
        nxt = cur.next
        cur.next = prev
        prev, cur = cur, nxt
    head = prev

    out = []
    walk = head
    while walk is not None:
        out.append(walk.value)
        walk = walk.next
    return out


if __name__ == "__main__":
    print(edit_chain([3, 8, 1, 6, 4, 9], 6))
