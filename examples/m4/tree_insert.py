"""M4 example: values inserted into a binary search tree, then one lookup.

Field names are deliberately unusual: the tree is recognised from objects of
one class that link to two objects of the same class.
"""

from algoverse import trace


class Cell:
    def __init__(self, key):
        self.key = key
        self.lo = None
        self.hi = None


def place(at, key):
    if at is None:
        return Cell(key)
    if key < at.key:
        at.lo = place(at.lo, key)
    else:
        at.hi = place(at.hi, key)
    return at


@trace
def build(keys, probe):
    top = None
    for k in keys:
        top = place(top, k)
    at = top
    while at is not None and at.key != probe:
        at = at.lo if probe < at.key else at.hi
    return at is not None


if __name__ == "__main__":
    print(build([50, 30, 70, 20, 40, 60, 80, 35, 65], 65))
