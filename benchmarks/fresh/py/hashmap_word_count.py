text = "the quick brown fox jumps over the lazy dog the fox"
counts = {}
for w in text.split():
    counts[w] = counts.get(w, 0) + 1
for w in sorted(counts, key=lambda k: (-counts[k], k)):
    print(w, counts[w])
inverse = {}
for w, c in counts.items():
    inverse.setdefault(c, []).append(w)
print(inverse)
