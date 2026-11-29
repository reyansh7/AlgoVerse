"""Universality probes for the semantics pass (TS tests only).

`zq` is the M2 BFS with every identifier renamed so no name carries a hint;
`qq` is a BFS variant whose frontier is a plain list used as a queue and whose
visited container is a set. Neither is special-cased anywhere.
"""

from collections import deque

from algoverse import trace


@trace
def zq(m, a, b):
    k = {a: None}
    w = deque([a])
    while w:
        u = w.popleft()
        if u == b:
            break
        for v in m[u]:
            if v not in k:
                k[v] = u
                w.append(v)
    r = []
    u = b
    while u is not None:
        r.append(u)
        u = k.get(u)
    r.reverse()
    return r


@trace
def qq(m, a):
    seen = set([a])
    todo = [a]
    order = []
    while todo:
        x = todo.pop(0)
        order.append(x)
        for y in m[x]:
            if y not in seen:
                seen.add(y)
                todo.append(y)
    return order
