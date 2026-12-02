"""M5 example: scan a string for a needle (character array + indices)."""
from algoverse import trace


@trace
def scan(text, needle):
    hits = []
    i = 0
    while i + len(needle) <= len(text):
        if text[i : i + len(needle)] == needle:
            hits.append(i)
            i += len(needle)
        else:
            i += 1
    return hits


if __name__ == "__main__":
    print(scan("ababcabcab", "abc"))
