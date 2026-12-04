import sys

data = list(map(int, sys.stdin.read().split()))
n = data[0]
values = data[1:1 + n]
smaller = [0] * n


def sort_count(indexes):
    if len(indexes) <= 1:
        return indexes
    mid = len(indexes) // 2
    left = sort_count(indexes[:mid])
    right = sort_count(indexes[mid:])
    merged = []
    j = 0
    for index in left:
        while j < len(right) and values[right[j]] < values[index]:
            merged.append(right[j])
            j += 1
        smaller[index] += j
        merged.append(index)
    merged.extend(right[j:])
    return merged


sort_count(list(range(n)))
print(*smaller)
