"""M2 failure example 1: an off-by-one that raises IndexError.

Run:  python examples/m2/failing_index.py
Python prints its normal traceback; Algoverse adds a short diagnostic and the
Studio keeps the full history up to the failing line.
"""

from algoverse import trace


@trace
def pairwise_gaps(values):
    gaps = []
    for i in range(len(values)):
        gaps.append(values[i + 1] - values[i])  # bug: the last i has no i + 1
    return gaps


if __name__ == "__main__":
    print(pairwise_gaps([3, 8, 9, 15, 22]))
