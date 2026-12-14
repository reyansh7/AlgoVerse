import sys
from collections import defaultdict

data = list(map(int, sys.stdin.read().split()))
count, queries = data[0], data[1]
cursor = 2
colors = defaultdict(list)
for _ in range(count - 1):
    left, right, weight, color = data[cursor:cursor + 4]
    cursor += 4
    colors[color].append((left, right, weight))
blocked = [False] * (count + 1)


def length(edges):
    if not edges:
        return None
    neighbors = defaultdict(list)
    for left, right, _weight in edges:
        neighbors[left].append(right)
        neighbors[right].append(left)
    if any(len(links) > 2 for links in neighbors.values()):
        return None
    ends = [node for node, links in neighbors.items() if len(links) == 1]
    if len(ends) != 2 or len(neighbors) != len(edges) + 1:
        return None
    if any(blocked[node] for node in neighbors):
        return None
    return sum(weight for _left, _right, weight in edges)


answers = []
for _ in range(queries):
    action, node = data[cursor], data[cursor + 1]
    cursor += 2
    blocked[node] = action == 0
    best = 0
    for edges in colors.values():
        value = length(edges)
        if value is not None:
            best = max(best, value)
    answers.append(best)
print("\n".join(map(str, answers)))
