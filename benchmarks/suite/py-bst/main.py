import sys
a = list(map(int, sys.stdin.read().split()[1:]))
def valid(i, lo, hi):
    if i >= len(a) or a[i] < 0:
        return True
    if not lo < a[i] < hi:
        return False
    return valid(2 * i + 1, lo, a[i]) and valid(2 * i + 2, a[i], hi)
print(1 if valid(0, -10 ** 18, 10 ** 18) else 0)
