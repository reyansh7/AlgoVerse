import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
digits = [int(ch) for ch in lines[1]]
for line in lines[2:]:
    kind, left, right = map(int, line.split())
    if kind == 1:
        digits[left - 1] = right
        continue
    answer = 0
    for start in range(left - 1, right):
        total = 0
        for end in range(start, right):
            total = (total + digits[end]) % 3
            if total == 0:
                answer += 1
    print(answer)
