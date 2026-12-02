"""M9 gallery: two shrinking bounds over a sorted list."""
from algoverse import trace


@trace
def search(items, target):
    lo, hi = 0, len(items) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if items[mid] == target:
            return mid
        if items[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1


if __name__ == "__main__":
    print(search([2, 5, 8, 12, 16, 23, 38, 56, 72, 91], 23))
