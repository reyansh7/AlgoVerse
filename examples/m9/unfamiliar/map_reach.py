"""Reachability over a dict adjacency — unfamiliar to the held-out corpus."""
def reach(adj, start, goal):
    seen = {start}
    q = [start]
    while q:
        u = q.pop(0)
        if u == goal:
            return True
        for v in adj.get(u, []):
            if v not in seen:
                seen.add(v)
                q.append(v)
    return False

def main():
    adj = {0: [1, 2], 1: [3], 2: [3], 3: []}
    print(int(reach(adj, 0, 3)))
    print(int(reach(adj, 3, 0)))

if __name__ == "__main__":
    main()
