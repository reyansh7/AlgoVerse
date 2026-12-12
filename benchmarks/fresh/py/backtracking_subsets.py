def subsets_with_sum(nums, target):
    result = []
    path = []

    def go(i, remaining):
        if remaining == 0:
            result.append(list(path))
        if i == len(nums) or remaining < 0:
            return
        for j in range(i, len(nums)):
            path.append(nums[j])
            go(j + 1, remaining - nums[j])
            path.pop()

    go(0, target)
    return result


print(subsets_with_sum([2, 3, 5, 7, 8], 10))
