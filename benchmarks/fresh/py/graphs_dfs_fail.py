adj = {
    "a": ["b", "c"],
    "b": ["d"],
    "c": ["d", "e"],
    "d": ["f"],
    "e": ["b"],
    "f": ["c"],
}


def dfs(u, state, order):
    state[u] = 1
    for v in adj[u]:
        if state.get(v, 0) == 1:
            raise ValueError("cycle detected at edge %s->%s" % (u, v))
        if state.get(v, 0) == 0:
            dfs(v, state, order)
    state[u] = 2
    order.append(u)


order = []
print("starting")
dfs("a", {}, order)
print(order)
