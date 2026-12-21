def max_scan(a):
    best = a[0]
    for x in a[1:]:
        best = max(best, x)
    return best
print(max_scan([3, 1, 4, 1, 5, 9, 2]))
