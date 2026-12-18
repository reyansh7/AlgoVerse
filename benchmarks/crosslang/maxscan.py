def max_scan(a):
    best = a[0]
    i = 1
    while i < len(a):
        if a[i] > best:
            best = a[i]
        i += 1
    return best
print(max_scan([3, 1, 4, 1, 5, 9, 2]))
