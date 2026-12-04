import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
tests = int(lines[0])
cursor = 1
answers = []
for _ in range(tests):
    count = int(lines[cursor])
    cursor += 1
    dishes = []
    for _dish in range(count):
        dishes.append(tuple(map(int, lines[cursor].split())))
        cursor += 1
    best = None
    assignment = [1] * count

    def consider(index):
        global best
        if index == count:
            anton = [dishes[i] for i, choice in enumerate(assignment) if choice & 1]
            trygub = [dishes[i] for i, choice in enumerate(assignment) if choice & 2]
            if not anton or not trygub:
                return
            disgust = (
                max(item[0] for item in anton)
                + max(item[1] for item in anton)
                + max(item[2] for item in trygub)
                + max(item[3] for item in trygub)
            )
            if best is None or disgust < best:
                best = disgust
            return
        for choice in (1, 2, 3):
            assignment[index] = choice
            consider(index + 1)

    consider(0)
    answers.append(best)
print("\n".join(map(str, answers)))
