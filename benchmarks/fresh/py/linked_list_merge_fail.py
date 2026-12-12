class Node:
    def __init__(self, val):
        self.val = val
        self.next = None


def build(items):
    dummy = Node(0)
    cur = dummy
    for v in items:
        cur.next = Node(v)
        cur = cur.next
    return dummy.next


def merge(a, b):
    dummy = Node(0)
    cur = dummy
    while a and b:
        if a.val <= b.val:
            cur.next, a = a, a.next
        else:
            cur.next, b = b, b.next
        cur = cur.next
    cur.next = a or b
    return dummy.next


def length(head):
    n = 0
    while head:
        n += 1
        head = head.next
    return n


m = merge(build([1, 4, 7]), build([2, 3, 9, 10]))
vals = []
p = m
while p:
    vals.append(p.val)
    p = p.next
print(vals)
if length(m) != 8:
    raise ValueError("unexpected length %d" % length(m))
