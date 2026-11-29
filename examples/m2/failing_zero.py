"""M2 failure example 2: a ZeroDivisionError on an empty bucket.

Run:  python examples/m2/failing_zero.py
"""

from algoverse import trace


@trace
def bucket_means(readings, buckets):
    sums = [0] * buckets
    counts = [0] * buckets
    for r in readings:
        b = r % buckets
        sums[b] += r
        counts[b] += 1
    means = []
    for b in range(buckets):
        means.append(sums[b] / counts[b])  # bug: a bucket can be empty
    return means


if __name__ == "__main__":
    print(bucket_means([4, 9, 14, 6, 11, 21], 5))
