import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
text = lines[0]
words = set(lines[1:])
ok = [False] * (len(text) + 1)
ok[0] = True
for i in range(len(text)):
    if not ok[i]:
        continue
    for word in words:
        j = i + len(word)
        if j <= len(text) and text[i:j] == word:
            ok[j] = True
print(1 if ok[-1] else 0)
