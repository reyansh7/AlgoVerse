import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
count = int(lines[0])
parent = [0] * (count + 1)
bit = [0] * (count + 1)
children = [[] for _ in range(count + 1)]
for index, line in enumerate(lines[1:], start=2):
    above, letter = line.split()
    parent[index] = int(above)
    bit[index] = 1 << (ord(letter) - ord("a"))
    children[parent[index]].append(index)
depth = [0] * (count + 1)
mask = [0] * (count + 1)


def stamp(node):
    for child in children[node]:
        depth[child] = depth[node] + 1
        mask[child] = mask[node] ^ bit[child]
        stamp(child)


stamp(1)


def ancestor(left, right):
    while depth[left] > depth[right]:
        left = parent[left]
    while depth[right] > depth[left]:
        right = parent[right]
    while left != right:
        left = parent[left]
        right = parent[right]
    return left


def members(node, bag):
    bag.append(node)
    for child in children[node]:
        members(child, bag)


answers = []
for root in range(1, count + 1):
    nodes = []
    members(root, nodes)
    best = 0
    for i, left in enumerate(nodes):
        for right in nodes[i + 1:]:
            path = mask[left] ^ mask[right]
            if path & (path - 1) == 0:
                shared = ancestor(left, right)
                best = max(best, depth[left] + depth[right] - 2 * depth[shared])
    answers.append(best)
print(*answers)
