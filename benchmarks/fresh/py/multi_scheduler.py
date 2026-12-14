import heapq

deps = {"build": ["compile", "link"], "compile": ["fetch"], "link": ["compile"], "fetch": [], "test": ["build"]}
cost = {"build": 2, "compile": 5, "link": 3, "fetch": 1, "test": 4}

indeg = {t: 0 for t in deps}
rev = {t: [] for t in deps}
for t, ds in deps.items():
    for d in ds:
        indeg[t] += 1
        rev[d].append(t)

ready = [(cost[t], t) for t in deps if indeg[t] == 0]
heapq.heapify(ready)
clock = 0
log = []
while ready:
    c, t = heapq.heappop(ready)
    clock += c
    log.append((t, clock))
    for nxt in rev[t]:
        indeg[nxt] -= 1
        if indeg[nxt] == 0:
            heapq.heappush(ready, (cost[nxt], nxt))
print(log)
print("total", clock)
