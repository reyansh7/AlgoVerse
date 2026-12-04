import sys

out = []
for line in sys.stdin.read().splitlines():
    s = line.strip()
    if not s:
        continue
    height = 0
    ok = True
    for ch in s:
        height += 1 if ch == "(" else -1
        if height < 0:
            ok = False
            break
    out.append("1" if ok and height == 0 else "0")
print("\n".join(out))
