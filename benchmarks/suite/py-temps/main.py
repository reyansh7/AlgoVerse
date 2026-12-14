import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
temps = data[1:1 + n]
answer = [0] * n
stack = []
for i, temp in enumerate(temps):
    while stack and temps[stack[-1]] < temp:
        j = stack.pop()
        answer[j] = i - j
    stack.append(i)
print(*answer)
