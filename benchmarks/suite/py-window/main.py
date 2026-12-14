import sys
from collections import deque

data = list(map(int, sys.stdin.read().split()))
n, k = data[0], data[1]
a = data[2:2 + n]
window = deque()
out = []
for i, value in enumerate(a):
    while window and window[0] <= i - k:
        window.popleft()
    while window and a[window[-1]] <= value:
        window.pop()
    window.append(i)
    if i >= k - 1:
        out.append(a[window[0]])
print(*out)
