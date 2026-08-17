"""Dynamic Python SDK test: heapify + extract-min via @visualize.

Requires presentation intent so the Player shows the hierarchical view:

  @visualize(structure="heap")

Run::

  $env:PYTHONPATH='sdk/python'   # or: pip install -e sdk/python
  Remove-Item Env:ALGOVERSE_NO_PLAYER -ErrorAction SilentlyContinue
  python my_heap_demo.py
"""

from __future__ import annotations

from algoverse import visualize


@visualize(structure="heap", views=["heap", "array", "output"])
def heap_sort_extract(arr):
    """Build a min-heap in-place, then extract mins into a result list."""
    n = len(arr)

    def sift_down(i, size):
        while True:
            left = 2 * i + 1
            right = 2 * i + 2
            smallest = i
            if left < size and arr[left] < arr[smallest]:
                smallest = left
            if right < size and arr[right] < arr[smallest]:
                smallest = right
            if smallest == i:
                break
            arr[i], arr[smallest] = arr[smallest], arr[i]
            i = smallest

    for i in range(n // 2 - 1, -1, -1):
        sift_down(i, n)

    out = []
    for end in range(n - 1, -1, -1):
        arr[0], arr[end] = arr[end], arr[0]
        out.append(arr[end])
        sift_down(0, end)

    return out


if __name__ == "__main__":
    data = [42, 7, 19, 3, 88, 11, 25, 1]
    result = heap_sort_extract(data)
    print("extracted mins:", result)
    print("expected:      ", sorted([42, 7, 19, 3, 88, 11, 25, 1]))
    if heap_sort_extract.last_player_url:
        print("player:", heap_sort_extract.last_player_url)
