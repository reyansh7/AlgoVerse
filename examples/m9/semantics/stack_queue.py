def main():
    # real LIFO use with a stack, and a queue with pop(0)
    stack = []
    for c in "(()())":
        if c == "(":
            stack.append(c)
        else:
            stack.pop()
    q = [1, 2, 3]
    seen = []
    while q:
        x = q.pop(0)
        seen.append(x)
        if x < 3:
            q.append(x + 3)
    return not stack, seen
