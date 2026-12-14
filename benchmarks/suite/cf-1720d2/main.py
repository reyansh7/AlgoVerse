import sys

data = list(map(int, sys.stdin.read().split()))
cursor = 1
tests = data[0]
answers = []
while tests:
    tests -= 1
    count = data[cursor]
    cursor += 1
    values = data[cursor:cursor + count]
    cursor += count
    best = [1] * count
    for right in range(count):
        for left in range(right):
            if (values[left] ^ right) < (values[right] ^ left):
                best[right] = max(best[right], best[left] + 1)
    answers.append(max(best))
print("\n".join(map(str, answers)))
