def main():
    # plain list used as a stack only by convention, plus a dict used as a counter
    history = []
    counts = {}
    for w in "to be or not to be".split():
        counts[w] = counts.get(w, 0) + 1
        history.append(w)
    last = history[-1]
    # a list that is only appended to is a collection, not a stack
    out = []
    for i in range(6):
        out.append(i * i)
    return counts, last, out
