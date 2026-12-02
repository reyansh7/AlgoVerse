"""M2 workload 1: in-place bubble sort of a plain Python list.

Run:  python examples/m2/bubble_sort.py
The Studio opens in your browser while the program runs (no Node needed).
Set ALGOVERSE_OPEN=0 to skip the browser, ALGOVERSE_DISABLE=1 to run untraced.
"""

from algoverse import trace


@trace
def bubble_sort(a):
    for i in range(len(a) - 1):
        for j in range(len(a) - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a


if __name__ == "__main__":
    numbers = [64, 34, 25, 12, 22, 11, 90, 47, 5, 73, 38, 56, 19, 81, 3, 60, 29, 95, 42, 8]
    result = bubble_sort(numbers)
    assert result is numbers and numbers == sorted(numbers)
    print(numbers)
