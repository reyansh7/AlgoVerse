"""Binary search via @visualize — watch lo/mid/hi converge on the target.

Run::

  Remove-Item Env:ALGOVERSE_NO_PLAYER -ErrorAction SilentlyContinue
  $env:PYTHONPATH='sdk/python'
  python my_binary_search_demo.py

Player: http://localhost:3210/
"""

from __future__ import annotations

from algoverse import visualize


@visualize  # auto story profile: binary_search (window bounds + mid probes)
def binary_search(arr, target):
    """Return index of target in a sorted array, or -1 if missing."""
    lo = 0
    hi = len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        # Each arr[mid] read becomes a highlighted probe in the Trace.
        if arr[mid] == target:
            return mid
        if arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1


if __name__ == "__main__":
    data = [1, 3, 5, 7, 9, 11, 15, 18, 21, 30]
    target = 15
    index = binary_search(data, target)
    print("sorted array:", data)
    print("target:", target)
    print("found at index:", index)
    print("expected:      ", data.index(target))
    if binary_search.last_player_url:
        print("player:", binary_search.last_player_url)
