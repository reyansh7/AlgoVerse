import sys
from collections import Counter

data = list(map(int, sys.stdin.read().split()))
n, m = data[0], data[1]
color = [0] + data[2:2 + n]
graph = [[] for _ in range(n + 1)]
pos = 2 + n
for _ in range(n - 1):
    a, b = data[pos], data[pos + 1]
    pos += 2
    graph[a].append(b)
    graph[b].append(a)


children = [[] for _ in range(n + 1)]


def root_at(u, parent):
    for v in graph[u]:
        if v != parent:
            children[u].append(v)
            root_at(v, u)


root_at(1, 0)


def collect(u, bag):
    bag.append(color[u])
    for v in children[u]:
        collect(v, bag)


for _ in range(m):
    vertex, need = data[pos], data[pos + 1]
    pos += 2
    bag = []
    collect(vertex, bag)
    counts = Counter(bag)
    print(sum(1 for count in counts.values() if count >= need))
