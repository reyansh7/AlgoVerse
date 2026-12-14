def max_window_sum(a, k):
    cur = sum(a[:k])
    best = cur
    start = 0
    for i in range(k, len(a)):
        cur += a[i] - a[i - k]
        if cur > best:
            best = cur
            start = i - k + 1
    return best, start


vals = [2, 1, 5, 1, 3, 2, 9, 1, 4]
print(max_window_sum(vals, 3))
print(max_window_sum(vals, 4))
