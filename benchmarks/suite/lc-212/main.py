import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
rows, cols = map(int, lines[0].split())
board = [list(lines[i + 1]) for i in range(rows)]
words = lines[rows + 1:]
root = {}
for word in words:
    node = root
    for ch in word:
        node = node.setdefault(ch, {})
    node["$"] = word
found = set()


def walk(r, c, node):
    ch = board[r][c]
    nxt = node.get(ch)
    if nxt is None:
        return
    if "$" in nxt:
        found.add(nxt["$"])
    board[r][c] = "#"
    for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        nr, nc = r + dr, c + dc
        if 0 <= nr < rows and 0 <= nc < cols and board[nr][nc] != "#":
            walk(nr, nc, nxt)
    board[r][c] = ch


for r in range(rows):
    for c in range(cols):
        walk(r, c, root)
print(*sorted(found))
