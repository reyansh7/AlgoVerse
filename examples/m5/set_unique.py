"""M5 example: first-seen unique values collected in a set."""
from algoverse import trace


@trace
def unique(items):
    seen = set()
    order = []
    for x in items:
        if x not in seen:
            seen.add(x)
            order.append(x)
    return order


if __name__ == "__main__":
    print(unique([3, 1, 3, 2, 1, 4, 2, 5]))
