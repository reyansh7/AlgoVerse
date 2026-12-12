def sift_down(a, i, n):
    while True:
        s = i
        l, r = 2 * i + 1, 2 * i + 2
        if l < n and a[l] > a[s]:
            s = l
        if r < n and a[r] > a[s]:
            s = r
        if s == i:
            return
        a[i], a[s] = a[s], a[i]
        i = s


def heap_sort(a):
    n = len(a)
    for i in range(n // 2 - 1, -1, -1):
        sift_down(a, i, n)
    print("max-heap:", a)
    for end in range(n - 1, 0, -1):
        a[0], a[end] = a[end], a[0]
        sift_down(a, 0, end)


arr = [4, 10, 3, 5, 1, 8, 7]
heap_sort(arr)
print(arr)
