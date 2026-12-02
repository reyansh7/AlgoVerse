"""M9 gallery: backtracking."""
from algoverse import trace


@trace
def queens(n):
    cols = []
    found = []

    def safe(r, c):
        return all(c != cc and abs(c - cc) != r - rr for rr, cc in enumerate(cols))

    def place(r):
        if r == n:
            found.append(list(cols))
            return
        for c in range(n):
            if safe(r, c):
                cols.append(c)
                place(r + 1)
                cols.pop()

    place(0)
    return found


if __name__ == "__main__":
    print(len(queens(5)))
