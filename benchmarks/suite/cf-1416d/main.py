import sys

data = list(map(int, sys.stdin.read().split()))
nodes, edges, queries = data[0], data[1], data[2]
value = [0] + data[3:3 + nodes]
cursor = 3 + nodes
links = []
for _ in range(edges):
    links.append([data[cursor], data[cursor + 1], True])
    cursor += 2
answers = []
for _ in range(queries):
    kind, item = data[cursor], data[cursor + 1]
    cursor += 2
    if kind == 2:
        links[item - 1][2] = False
        continue
    seen = set()
    stack = [item]
    while stack:
        node = stack.pop()
        if node in seen:
            continue
        seen.add(node)
        for left, right, present in links:
            if not present:
                continue
            if left == node and right not in seen:
                stack.append(right)
            elif right == node and left not in seen:
                stack.append(left)
    chosen = max(seen, key=lambda node: value[node])
    answers.append(value[chosen])
    value[chosen] = 0
print("\n".join(map(str, answers)))
