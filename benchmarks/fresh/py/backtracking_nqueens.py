def solve(n):
    cols = []
    sols = []

    def safe(r, c):
        for pr, pc in enumerate(cols):
            if pc == c or abs(pc - c) == r - pr:
                return False
        return True

    def place(r):
        if r == n:
            sols.append(tuple(cols))
            return
        for c in range(n):
            if safe(r, c):
                cols.append(c)
                place(r + 1)
                cols.pop()

    place(0)
    return sols


res = solve(5)
print(len(res), "solutions for n=5")
print(res[0])
