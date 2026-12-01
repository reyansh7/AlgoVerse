"""M5 example: frequency map built from a token list."""
from algoverse import trace


@trace
def count(words):
    freq = {}
    for w in words:
        freq[w] = freq.get(w, 0) + 1
    return freq


if __name__ == "__main__":
    print(count(["may", "be", "may", "not", "be", "may"]))
