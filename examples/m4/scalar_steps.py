"""M4 example: a program with no data structure at all (generic fallback)."""

from algoverse import trace


@trace
def ways(n):
    a, b = 1, 1
    for _ in range(n):
        a, b = b, a + b
    return a


if __name__ == "__main__":
    print(ways(10))
