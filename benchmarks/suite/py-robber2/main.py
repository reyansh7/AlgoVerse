import sys

data = list(map(int, sys.stdin.read().split()))
a = data[1:1 + data[0]]


def rob(values):
    prev = cur = 0
    for x in values:
        prev, cur = cur, cur if cur > prev + x else prev + x
    return cur


if len(a) == 1:
    print(a[0])
else:
    print(max(rob(a[:-1]), rob(a[1:])))
