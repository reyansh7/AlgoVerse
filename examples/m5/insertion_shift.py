"""M5 example: insertion sort by shifting, then dropping duplicates in place.

Shifts copy a neighbour's value one slot over (drawn as a move); `del`
removes a slot (drawn as a delete). Values only, no names, drive the scene.
"""

from algoverse import trace


@trace
def sort_unique(a):
    for i in range(1, len(a)):
        key = a[i]
        j = i - 1
        while j >= 0 and a[j] > key:
            a[j + 1] = a[j]
            j -= 1
        a[j + 1] = key
    k = 1
    while k < len(a):
        if a[k] == a[k - 1]:
            del a[k]
        else:
            k += 1
    return a


if __name__ == "__main__":
    print(sort_unique([5, 2, 9, 2, 7, 1, 5]))
