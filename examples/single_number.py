"""LeetCode 136 — Single Number (XOR fold) via @visualize.

Run from repo root::

  pip install -e sdk/python
  python examples/single_number.py

Uses index access (nums[i]) so AlgoVerse can highlight each visit.
Name the function ``single_number`` so story=\"auto\" picks the XOR narrative.
"""

from __future__ import annotations

from algoverse import visualize


@visualize
def single_number(nums):
    """Every element appears twice except one — XOR cancels pairs."""
    result = 0
    for i in range(len(nums)):
        result ^= nums[i]
    return result


if __name__ == "__main__":
    # Classic example: 1 and 2 cancel; 4 remains.
    answer = single_number([4, 1, 2, 1, 2])
    print("single number:", answer)
    if single_number.last_player_url:
        print("player:", single_number.last_player_url)
