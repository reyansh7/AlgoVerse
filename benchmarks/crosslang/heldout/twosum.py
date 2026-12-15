def two_sum(a, t):
    for i in range(len(a)):
        for j in range(i + 1, len(a)):
            if a[i] + a[j] == t:
                return i + j
    return -1
print(two_sum([2, 7, 11, 15], 9))
