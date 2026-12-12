def pair_with_sum(a, target):
    lo, hi = 0, len(a) - 1
    while lo < hi:
        s = a[lo] + a[hi]
        if s == target:
            return lo, hi
        if s < target:
            lo += 1
        else:
            hi -= 1
    return None


sorted_vals = [1, 3, 4, 6, 8, 11, 15]
for t in (10, 19, 30):
    print(t, pair_with_sum(sorted_vals, t))
