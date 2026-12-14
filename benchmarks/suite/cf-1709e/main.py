import sys

data = list(map(int, sys.stdin.read().split()))
count = data[0]
values = [0] + data[1:1 + count]
graph = [[] for _ in range(count + 1)]
for index in range(1 + count, len(data), 2):
    left, right = data[index], data[index + 1]
    graph[left].append(right)
    graph[right].append(left)
parent = [0] * (count + 1)
depth = [0] * (count + 1)


def root_at(node, above):
    parent[node] = above
    for nxt in graph[node]:
        if nxt != above:
            depth[nxt] = depth[node] + 1
            root_at(nxt, node)


root_at(1, 0)


def route(left, right):
    nodes = []
    while left != right:
        if depth[left] >= depth[right]:
            nodes.append(left)
            left = parent[left]
        else:
            nodes.append(right)
            right = parent[right]
    nodes.append(left)
    return nodes


zero_paths = []
for left in range(1, count + 1):
    for right in range(left + 1, count + 1):
        nodes = route(left, right)
        total = 0
        for node in nodes:
            total ^= values[node]
        if total == 0:
            zero_paths.append(nodes)
answer = count
for mask in range(1 << count):
    chosen = mask
    if all(any(chosen & (1 << (node - 1)) for node in nodes) for nodes in zero_paths):
        answer = min(answer, chosen.bit_count())
print(answer)
