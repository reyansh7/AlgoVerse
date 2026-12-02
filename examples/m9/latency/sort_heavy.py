"""Latency workload: long structure-mode sort. The Studio must show the array long before this returns."""
from algoverse import trace


@trace
def bubble(a):
    n = len(a)
    for i in range(n):
        for j in range(n - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a


bubble(list(range(1000, 0, -1)))
