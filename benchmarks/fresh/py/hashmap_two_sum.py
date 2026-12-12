def two_sum(nums, target):
    seen = {}
    for i, x in enumerate(nums):
        need = target - x
        if need in seen:
            return seen[need], i
        seen[x] = i
    return None


def group_anagrams(words):
    groups = {}
    for w in words:
        groups.setdefault("".join(sorted(w)), []).append(w)
    return list(groups.values())


print(two_sum([2, 7, 11, 15, 3, 6], 9))
print(two_sum([1, 2, 3], 100))
print(group_anagrams(["eat", "tea", "tan", "ate", "nat", "bat"]))
