import sys

data = list(map(int, sys.stdin.read().split()))
it = iter(data)
n = next(it)
spans = sorted((next(it), next(it)) for _ in range(n))
merged = [list(spans[0])]
for left, right in spans[1:]:
    if left <= merged[-1][1]:
        if right > merged[-1][1]:
            merged[-1][1] = right
    else:
        merged.append([left, right])
for left, right in merged:
    print(left, right)
