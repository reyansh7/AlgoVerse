"""Quick sort via @visualize.

Run (no npm / no CLI)::

  pip install -e sdk/python
  python examples/quick_visualize.py

Opens the embedded player on http://localhost:3210 with the Quick Sort story
(choose pivot, partition, then recurse on both sides).

Disable the player for headless runs::

  set ALGOVERSE_NO_PLAYER=1
  python examples/quick_visualize.py
"""

from __future__ import annotations

from algoverse import visualize


@visualize
def quick_sort(arr):
    def partition(lo, hi):
        pivot = arr[hi]
        i = lo
        for j in range(lo, hi):
            if arr[j] <= pivot:
                arr[i], arr[j] = arr[j], arr[i]
                i += 1
        arr[i], arr[hi] = arr[hi], arr[i]
        return i

    def qs(lo, hi):
        if lo < hi:
            p = partition(lo, hi)
            qs(lo, p - 1)
            qs(p + 1, hi)

    if arr:
        qs(0, len(arr) - 1)
    return arr


if __name__ == "__main__":
    result = quick_sort([5, 4, 3, 2])
    print("result:", result)
    if quick_sort.last_player_url:
        print("player:", quick_sort.last_player_url)
    if quick_sort.last_path:
        print("trace file:", quick_sort.last_path)
