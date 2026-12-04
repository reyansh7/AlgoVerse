import sys

data = list(map(int, sys.stdin.read().split()))
cursor = 1
tests = data[0]
answers = []
while tests:
    tests -= 1
    nodes, edges, queries = data[cursor], data[cursor + 1], data[cursor + 2]
    cursor += 3
    links = []
    for _ in range(edges):
        links.append((data[cursor], data[cursor + 1]))
        cursor += 2
    for _ in range(queries):
        left, right = data[cursor] - 1, data[cursor + 1]
        cursor += 2
        parent = list(range(nodes + 1))

        def find(node):
            while parent[node] != node:
                parent[node] = parent[parent[node]]
                node = parent[node]
            return node

        pieces = nodes
        for u, v in links[left:right]:
            if u == v:
                continue
            ru, rv = find(u), find(v)
            if ru != rv:
                parent[ru] = rv
                pieces -= 1
        answers.append(pieces)
print("\n".join(map(str, answers)))
