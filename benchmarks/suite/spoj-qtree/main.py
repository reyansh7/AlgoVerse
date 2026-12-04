import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
cursor = 1
tests = int(lines[0])
answers = []
while tests:
    tests -= 1
    count = int(lines[cursor])
    cursor += 1
    graph = [[] for _ in range(count + 1)]
    for edge_id in range(1, count):
        left, right, cost = map(int, lines[cursor].split())
        cursor += 1
        graph[left].append((right, cost, edge_id))
        graph[right].append((left, cost, edge_id))
    parent = [0] * (count + 1)
    depth = [0] * (count + 1)
    cost_to_parent = [0] * (count + 1)
    child_of_edge = [0] * count

    def root_at(node, above):
        for nxt, cost, edge_id in graph[node]:
            if nxt != above:
                parent[nxt] = node
                depth[nxt] = depth[node] + 1
                cost_to_parent[nxt] = cost
                child_of_edge[edge_id] = nxt
                root_at(nxt, node)

    root_at(1, 0)
    while True:
        parts = lines[cursor].split()
        cursor += 1
        if parts[0] == "DONE":
            break
        if parts[0] == "CHANGE":
            cost_to_parent[child_of_edge[int(parts[1])]] = int(parts[2])
            continue
        left, right = int(parts[1]), int(parts[2])
        best = 0
        while left != right:
            if depth[left] >= depth[right]:
                best = max(best, cost_to_parent[left])
                left = parent[left]
            else:
                best = max(best, cost_to_parent[right])
                right = parent[right]
        answers.append(best)
print("\n".join(map(str, answers)))
