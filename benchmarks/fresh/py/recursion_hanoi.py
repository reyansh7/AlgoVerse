moves = []


def hanoi(n, src, dst, aux):
    if n == 0:
        return
    hanoi(n - 1, src, aux, dst)
    moves.append((src, dst))
    hanoi(n - 1, aux, dst, src)


hanoi(4, "A", "C", "B")
print(len(moves), "moves")
print(moves[:6])
