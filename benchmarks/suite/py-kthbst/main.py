import sys
data = list(map(int, sys.stdin.read().split()))
k = data[0]
a = data[2:]
order = []
def walk(i):
    if i >= len(a) or a[i] < 0:
        return
    walk(2 * i + 1)
    order.append(a[i])
    walk(2 * i + 2)
walk(0)
print(order[k - 1])
