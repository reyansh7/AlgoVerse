import sys
from collections import Counter

data = list(map(int, sys.stdin.read().split()))
n = data[0]
color = [0] + data[1:1 + n]
graph = [[] for _ in range(n + 1)]
for i in range(1 + n, len(data), 2):
    u, v = data[i], data[i + 1]
    graph[u].append(v)
    graph[v].append(u)
size = [0] * (n + 1)


def measure(u, parent):
    size[u] = 1
    kids = []
    for v in graph[u]:
        if v != parent:
            measure(v, u)
            size[u] += size[v]
            kids.append(v)
    graph[u] = kids


answer = [0] * (n + 1)


def add_color(freq, best, total, col, count):
    freq[col] += count
    if freq[col] > best:
        return freq[col], col
    if freq[col] == best:
        return best, total + col
    return best, total


def solve(u):
    heavy = max(graph[u], key=lambda v: size[v]) if graph[u] else None
    if heavy is None:
        freq = Counter({color[u]: 1})
        answer[u] = color[u]
        return freq, 1, color[u]
    freq, best, total = solve(heavy)
    best, total = add_color(freq, best, total, color[u], 1)
    for v in graph[u]:
        if v == heavy:
            continue
        sub, _, _ = solve(v)
        for col, count in sub.items():
            best, total = add_color(freq, best, total, col, count)
    answer[u] = total
    return freq, best, total


measure(1, 0)
solve(1)
print(*answer[1:])
