import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
values = data[1:1 + n]
answer = [-1] * n
stack = []
for i in range(n - 1, -1, -1):
    while stack and stack[-1] <= values[i]:
        stack.pop()
    if stack:
        answer[i] = stack[-1]
    stack.append(values[i])
print(*answer)
