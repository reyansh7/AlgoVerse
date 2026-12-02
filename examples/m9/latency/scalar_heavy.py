"""Latency workload: scalar-only numeric loop (a million iterations)."""
from algoverse import trace


@trace
def collatz_total(limit):
    total = 0
    for start in range(1, limit):
        n = start
        while n != 1:
            n = n // 2 if n % 2 == 0 else 3 * n + 1
            total += 1
    return total


collatz_total(20000)
