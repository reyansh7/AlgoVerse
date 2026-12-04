import sys

data = list(map(int, sys.stdin.read().split()))
n, m, first = data[0], data[1], data[2]
meetings = []
it = iter(data[3:])
for _ in range(m):
    meetings.append((next(it), next(it), next(it)))
meetings.sort(key=lambda item: item[2])
know = [False] * n
know[0] = True
know[first] = True
parent = list(range(n))


def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


i = 0
while i < len(meetings):
    j = i
    while j < len(meetings) and meetings[j][2] == meetings[i][2]:
        j += 1
    parent = list(range(n))
    for x, y, _ in meetings[i:j]:
        parent[find(x)] = find(y)
    groups = {}
    for person in range(n):
        groups.setdefault(find(person), []).append(person)
    for group in groups.values():
        if any(know[person] for person in group):
            for person in group:
                know[person] = True
    i = j
print(*(i for i in range(n) if know[i]))
