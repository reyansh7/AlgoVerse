def dedup(a):
    if not a:
        return 0
    w = 1
    for r in range(1, len(a)):
        if a[r] != a[w - 1]:
            a[w] = a[r]
            w += 1
    return w


def partition_zeros(a):
    w = 0
    for r in range(len(a)):
        if a[r] != 0:
            a[w], a[r] = a[r], a[w]
            w += 1


xs = [1, 1, 2, 2, 2, 3, 5, 5, 8]
k = dedup(xs)
print(k, xs[:k])
ys = [0, 4, 0, 7, 0, 0, 2]
partition_zeros(ys)
print(ys)
