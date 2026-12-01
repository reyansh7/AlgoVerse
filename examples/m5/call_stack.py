"""M5 example: recursion drawn as a call stack.

`ways` counts climbing patterns with plain (unmemoised) recursion; `depth`
recurses deeper than the call-stack panel shows, so older frames fold away
and come back on return.
"""

from algoverse import trace


def ways(n):
    if n <= 1:
        return 1
    return ways(n - 1) + ways(n - 2)


def depth(n):
    if n == 0:
        return 0
    return 1 + depth(n - 1)


@trace
def climb(n, deep):
    return ways(n), depth(deep)


if __name__ == "__main__":
    print(climb(5, 14))
