import sys

pat, text = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
pi = [0] * len(pat)
k = 0
for i in range(1, len(pat)):
    while k and pat[k] != pat[i]:
        k = pi[k - 1]
    if pat[k] == pat[i]:
        k += 1
    pi[i] = k
hits = []
k = 0
for i, ch in enumerate(text):
    while k and pat[k] != ch:
        k = pi[k - 1]
    if pat[k] == ch:
        k += 1
    if k == len(pat):
        hits.append(i - len(pat) + 1)
        k = pi[k - 1]
print(*hits)
