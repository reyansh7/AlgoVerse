import sys

data = list(map(int, sys.stdin.read().split()))
points, queries = data[0], data[1]
marked = [False] * (points + 1)
segments = []
cursor = 2
answers = []
for _ in range(queries):
    if data[cursor] == 0:
        left, right = data[cursor + 1], data[cursor + 2]
        cursor += 3
        if any(not marked[point] for point in range(left, right + 1)):
            segments.append((left, right))
        continue
    point = data[cursor + 1]
    cursor += 2
    marked[point] = True
    activated = 0
    for left, right in segments:
        if left <= point <= right and all(marked[index] for index in range(left, right + 1)):
            activated += 1
    answers.append(activated)
print("\n".join(map(str, answers)))
