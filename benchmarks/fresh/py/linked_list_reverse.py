class Node:
    def __init__(self, val, nxt=None):
        self.val = val
        self.next = nxt


def from_list(items):
    head = None
    for v in reversed(items):
        head = Node(v, head)
    return head


def to_list(head):
    out = []
    while head:
        out.append(head.val)
        head = head.next
    return out


def reverse(head):
    prev = None
    while head:
        nxt = head.next
        head.next = prev
        prev = head
        head = nxt
    return prev


lst = from_list([1, 2, 3, 4, 5, 6])
print(to_list(lst))
lst = reverse(lst)
print(to_list(lst))
