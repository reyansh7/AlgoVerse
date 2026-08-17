"""Merge sort via @visualize.

Run (no npm / no CLI)::

  pip install -e sdk/python
  python examples/merge_visualize.py

Opens the embedded player on http://localhost:3210 with the Merge Sort story
(divide ranges, then merge ordered halves with visible writes).

Disable the player for headless runs::

  set ALGOVERSE_NO_PLAYER=1
  python examples/merge_visualize.py
"""

from __future__ import annotations

from algoverse import visualize


@visualize
def merge_sort(arr):
    def sort_range(lo, hi):
        if hi - lo <= 1:
            return
        mid = (lo + hi) // 2
        sort_range(lo, mid)
        sort_range(mid, hi)
        left = [arr[i] for i in range(lo, mid)]
        right = [arr[i] for i in range(mid, hi)]
        i = j = 0
        k = lo
        while i < len(left) and j < len(right):
            if left[i] <= right[j]:
                arr[k] = left[i]
                i += 1
            else:
                arr[k] = right[j]
                j += 1
            k += 1
        while i < len(left):
            arr[k] = left[i]
            i += 1
            k += 1
        while j < len(right):
            arr[k] = right[j]
            j += 1
            k += 1

    sort_range(0, len(arr))
    return arr


if __name__ == "__main__":
    result = merge_sort([5, 4, 3, 2])
    print("result:", result)
    if merge_sort.last_player_url:
        print("player:", merge_sort.last_player_url)
    if merge_sort.last_path:
        print("trace file:", merge_sort.last_path)
