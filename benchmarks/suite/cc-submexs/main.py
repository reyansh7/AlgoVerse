import sys

data = list(map(int, sys.stdin.read().split()))
cursor = 1
answers = []
for _ in range(data[0]):
    count = data[cursor]
    cursor += 1
    parents = data[cursor:cursor + count - 1]
    cursor += count - 1
    children = [[] for _ in range(count + 1)]
    for node, parent in enumerate(parents, start=2):
        children[parent].append(node)
    score = [0] * (count + 1)

    def walk(node):
        size = 1
        best = 0
        for child in children[node]:
            size += walk(child)
            best = max(best, score[child])
        score[node] = best + size
        return size

    walk(1)
    answers.append(score[1])
print("\n".join(map(str, answers)))
