"""Latency workload: recursion with ~28k calls."""
from algoverse import trace


@trace
def fib(n):
    if n < 2:
        return n
    return fib(n - 1) + fib(n - 2)


fib(22)
