"""TEST AID ONLY (E2E fixture, never shipped as an example).

The same bubble sort as examples/m2/bubble_sort.py plus a 0.6 s sleep per pass,
so live.spec.ts can prove that steps render WHILE the program is still running
(a sub-millisecond sort would finish before the browser connects). Shipped
examples never sleep; animation timing comes only from the Studio's playback
clock and never depends on how fast the user's algorithm runs.
"""

import time

from algoverse import trace


@trace(live=True)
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
