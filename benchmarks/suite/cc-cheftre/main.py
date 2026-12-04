import sys

data = list(map(int, sys.stdin.read().split()))
count, queries = data[0], data[1]
values = [0] + data[2:2 + count]
graph = [[] for _ in range(count + 1)]
cursor = 2 + count
for _ in range(count - 1):
    left, right = data[cursor], data[cursor + 1]
    cursor += 2
    graph[left].append(right)
    graph[right].append(left)
parent = [0] * (count + 1)
depth = [0] * (count + 1)


def root_at(node, above):
    for nxt in graph[node]:
        if nxt != above:
            parent[nxt] = node
            depth[nxt] = depth[node] + 1
            root_at(nxt, node)


root_at(1, 0)


def route(left, right):
    upward = []
    downward = []
    while depth[left] > depth[right]:
        upward.append(left)
        left = parent[left]
    while depth[right] > depth[left]:
        downward.append(right)
        right = parent[right]
    while left != right:
        upward.append(left)
        downward.append(right)
        left = parent[left]
        right = parent[right]
    upward.append(left)
    return upward + downward[::-1]


answers = []
for _ in range(queries):
    kind = data[cursor]
    if kind == 1:
        left, right = data[cursor + 1], data[cursor + 2]
        cursor += 3
        nodes = route(left, right)
        stored = [values[node] for node in nodes]
        for node, value in zip(nodes, reversed(stored)):
            values[node] = value
        continue
    source_left, source_right, dest_left, dest_right = data[cursor + 1:cursor + 5]
    cursor += 5
    source = route(source_left, source_right)
    dest = route(dest_left, dest_right)
    if kind == 2:
        same = [values[node] for node in source] == [values[node] for node in dest]
        answers.append("Yes" if same else "No")
    else:
        stored = [values[node] for node in source]
        for node, value in zip(dest, stored):
            values[node] = value
print("\n".join(answers))
