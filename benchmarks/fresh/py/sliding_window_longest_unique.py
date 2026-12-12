def longest_unique(s):
    seen = {}
    left = 0
    best = (0, 0)
    for right, ch in enumerate(s):
        if ch in seen and seen[ch] >= left:
            left = seen[ch] + 1
        seen[ch] = right
        if right - left + 1 > best[1] - best[0]:
            best = (left, right + 1)
    return s[best[0]:best[1]]


for word in ["abcabcbb", "pwwkew", "dvdf", "aaaa"]:
    print(word, "->", longest_unique(word))
