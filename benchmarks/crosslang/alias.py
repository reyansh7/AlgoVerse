class Node:
    def __init__(self, v):
        self.v = v
        self.next = None
def build():
    a = Node(1)
    b = Node(2)
    a.next = b
    alias = a
    alias.next.v = 9
    return a.next.v
print(build())
