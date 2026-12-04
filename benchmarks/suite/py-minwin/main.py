import sys

s, need = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
want = {}
for ch in need:
    want[ch] = want.get(ch, 0) + 1
missing = len(want)
have = {}
formed = 0
best = None
left = 0
for right, ch in enumerate(s):
    have[ch] = have.get(ch, 0) + 1
    if ch in want and have[ch] == want[ch]:
        formed += 1
    while formed == missing and left <= right:
        if best is None or right - left + 1 < best[0]:
            best = (right - left + 1, left)
        drop = s[left]
        have[drop] -= 1
        if drop in want and have[drop] < want[drop]:
            formed -= 1
        left += 1
print("" if best is None else s[best[1]:best[1] + best[0]])
