def build_prefix(a):
    p = [0]
    for x in a:
        p.append(p[-1] + x)
    return p


def range_sum(p, l, r):
    return p[r + 1] - p[l]


data = [3, 1, 4, 1, 5, 9, 2, 6]
pre = build_prefix(data)
print("prefix:", pre)
for l, r in [(0, 3), (2, 5), (4, 7)]:
    print("sum", l, r, "=", range_sum(pre, l, r))
