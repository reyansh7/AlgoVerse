import sys

root = {}


def insert(word):
    node = root
    for ch in word:
        node = node.setdefault(ch, {})
    node["$"] = node.get("$", 0) + 1


def count_prefix(prefix):
    node = root
    for ch in prefix:
        node = node.get(ch)
        if node is None:
            return 0

    def walk(cur):
        total = cur.get("$", 0)
        for key, child in cur.items():
            if key != "$":
                total += walk(child)
        return total

    return walk(node)


out = []
for line in sys.stdin.read().splitlines():
    parts = line.split()
    if not parts:
        continue
    if parts[0] == "add":
        insert(parts[1])
    else:
        out.append(str(count_prefix(parts[1])))
print("\n".join(out))
