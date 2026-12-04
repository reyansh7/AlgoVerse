import sys
data = list(map(int, sys.stdin.read().split()))
h = data[1:]
i, j = 0, len(h) - 1
best = 0
while i < j:
    area = (j - i) * (h[i] if h[i] < h[j] else h[j])
    if area > best:
        best = area
    if h[i] < h[j]:
        i += 1
    else:
        j -= 1
print(best)
