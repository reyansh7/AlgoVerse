import sys

data = list(map(int, sys.stdin.read().split()))
count = data[0]
graph = [[] for _ in range(count + 1)]
for index in range(1, count * 2 - 1, 2):
    left, right = data[index], data[index + 1]
    graph[left].append(right)
    graph[right].append(left)
black = [True] * (count + 1)
cursor = count * 2 - 1
operations = data[cursor]
cursor += 1
answers = []
for _ in range(operations):
    kind, node = data[cursor], data[cursor + 1]
    cursor += 2
    if kind == 1:
        black[node] = not black[node]
        continue
    seen = set()
    stack = [node]
    color = black[node]
    while stack:
        current = stack.pop()
        if current in seen or black[current] != color:
            continue
        seen.add(current)
        stack.extend(graph[current])
    answers.append(len(seen))
print("\n".join(map(str, answers)))
