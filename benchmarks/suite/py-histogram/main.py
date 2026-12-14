import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
heights = data[1:1 + n] + [0]
stack = [-1]
best = 0
for i, height in enumerate(heights):
    while stack[-1] != -1 and heights[stack[-1]] > height:
        h = heights[stack.pop()]
        width = i - stack[-1] - 1
        if h * width > best:
            best = h * width
    stack.append(i)
print(best)
