import sys

freq = {}
lines = 0
for line in sys.stdin:
    lines += 1
    for w in line.split():
        w = w.lower()
        freq[w] = freq.get(w, 0) + 1
print("lines:", lines)
for w in sorted(freq):
    print(w, freq[w])
