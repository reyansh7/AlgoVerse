class Node:
    def __init__(self, val, parent=None):
        self.val = val
        self.parent = parent
        self.left = None
        self.right = None


def build():
    root = Node(8)
    root.left = Node(3, root)
    root.right = Node(10, root)
    root.left.left = Node(1, root.left)
    root.left.right = Node(6, root.left)
    root.left.right.left = Node(4, root.left.right)
    root.left.right.right = Node(7, root.left.right)
    return root


def lca(root, p, q):
    if root is None or root is p or root is q:
        return root
    left = lca(root.left, p, q)
    right = lca(root.right, p, q)
    if left and right:
        return root
    return left or right


def main():
    root = build()
    p = root.left.left
    q = root.left.right.right
    return lca(root, p, q).val
