"""M9 gallery: plain recursion. The Studio composes a call tree from the frames it observed."""
from algoverse import trace


@trace
def fib(n):
    if n < 2:
        return n
    return fib(n - 1) + fib(n - 2)


if __name__ == "__main__":
    print(fib(5))
