"""Merge sort via @visualize — divide ranges, then merge with visible writes.

Run::

  Remove-Item Env:ALGOVERSE_NO_PLAYER -ErrorAction SilentlyContinue
  $env:PYTHONPATH='sdk/python'
  python my_merge_sort_demo.py

Player: http://localhost:3210/
"""

from __future__ import annotations

from algoverse import visualize


@visualize
def merge_sort(arr):
    """In-place merge sort over arr[lo:hi)."""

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
    data = [38, 27, 43, 3, 9, 82, 10]
    expected = sorted(data)
    result = merge_sort(list(data))
    print("input:   ", data)
    print("result:  ", result)
    print("expected:", expected)
    if merge_sort.last_player_url:
        print("player:", merge_sort.last_player_url)
