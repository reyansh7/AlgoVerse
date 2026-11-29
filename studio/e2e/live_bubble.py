"""Live-playback demo for the E2E recording: the same bubble sort, with a short
sleep per pass so the Studio visibly follows a program that is still running."""

import time

from algoverse import trace


@trace
def bubble_sort(a):
    for i in range(len(a) - 1):
        for j in range(len(a) - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
        time.sleep(0.6)
    return a


if __name__ == "__main__":
    numbers = [64, 34, 25, 12, 22, 11, 90, 47, 5, 73, 38, 56]
    result = bubble_sort(numbers)
    assert result is numbers and numbers == sorted(numbers)
    print(numbers, flush=True)
