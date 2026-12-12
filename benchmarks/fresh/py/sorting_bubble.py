def bubble_sort(a):
    n = len(a)
    swaps = 0
    for i in range(n - 1):
        swapped = False
        for j in range(n - 1 - i):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
                swaps += 1
                swapped = True
        print("pass", i, a)
        if not swapped:
            break
    return swaps


nums = [7, 3, 9, 1, 5, 2]
s = bubble_sort(nums)
print("sorted:", nums, "swaps:", s)
