import sys

s = sys.stdin.read().strip()
best = 1 if s else 0
for center in range(len(s)):
    for left, right in ((center, center), (center, center + 1)):
        while left >= 0 and right < len(s) and s[left] == s[right]:
            if right - left + 1 > best:
                best = right - left + 1
            left -= 1
            right += 1
print(best)
