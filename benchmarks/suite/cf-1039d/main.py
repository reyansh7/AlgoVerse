import sys

data = list(map(int, sys.stdin.read().split()))
count = data[0]
graph = [[] for _ in range(count + 1)]
for index in range(1, len(data), 2):
    left, right = data[index], data[index + 1]
    graph[left].append(right)
    graph[right].append(left)
children = [[] for _ in range(count + 1)]


def root_at(node, parent):
    for nxt in graph[node]:
        if nxt != parent:
            children[node].append(nxt)
            root_at(nxt, node)


root_at(1, 0)
down = [0] * (count + 1)


def paths(length):
    total = 0

    def walk(node):
        nonlocal total
        best = second = 0
        for child in children[node]:
            walk(child)
            chain = down[child]
            if chain >= best:
                second = best
                best = chain
            elif chain > second:
                second = chain
        if best + second + 1 >= length:
            total += 1
            down[node] = 0
        else:
            down[node] = best + 1

    walk(1)
    return total


print("\n".join(str(paths(length)) for length in range(1, count + 1)))
