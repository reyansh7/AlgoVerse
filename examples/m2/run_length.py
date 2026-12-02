"""M2 generic example: an ad-hoc algorithm Algoverse has never seen.

Encodes a string as run lengths, keeps a tally of the longest run per symbol,
and returns both. No sorting, no graph: the Studio falls back to its generic
view (objects, mutations and code), driven purely by observed events.
"""

from algoverse import trace


@trace
def squeeze(text):
    runs = []
    longest = {}
    prev, count = None, 0
    for ch in text:
        if ch == prev:
            count += 1
            continue
        if prev is not None:
            runs.append((prev, count))
            longest[prev] = max(longest.get(prev, 0), count)
        prev, count = ch, 1
    if prev is not None:
        runs.append((prev, count))
        longest[prev] = max(longest.get(prev, 0), count)
    return runs, longest


if __name__ == "__main__":
    print(squeeze("aaabccddddbbbaae"))
