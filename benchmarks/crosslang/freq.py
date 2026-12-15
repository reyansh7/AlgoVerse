def freq(xs):
    counts = {}
    for x in xs:
        counts[x] = counts.get(x, 0) + 1
    return counts.get(2, 0)
print(freq([1, 2, 2, 3, 2, 4]))
