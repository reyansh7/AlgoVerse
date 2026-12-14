import sys
words = sys.stdin.read().split()
pref = words[0]
for word in words[1:]:
    i = 0
    while i < len(pref) and i < len(word) and pref[i] == word[i]:
        i += 1
    pref = pref[:i]
print(pref)
