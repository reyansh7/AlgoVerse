"""M5 example: a stack and a queue working together.

Brackets are matched with a list used as a stack; finished groups wait in a
deque used as a queue and are served first-in, first-out.
"""

from collections import deque

from algoverse import trace

PAIRS = {")": "(", "]": "[", "}": "{"}


@trace
def match_and_serve(text):
    opened = []
    ready = deque()
    depth_seen = 0
    for i, ch in enumerate(text):
        if ch in "([{":
            opened.append(ch)
            depth_seen = max(depth_seen, len(opened))
        elif ch in PAIRS:
            if not opened or opened[-1] != PAIRS[ch]:
                return None
            opened.pop()
            ready.append(i)
            if len(ready) > 3:
                ready.popleft()
    served = []
    while ready:
        served.append(ready.popleft())
    return served, depth_seen


if __name__ == "__main__":
    print(match_and_serve("{[()()]([])}"))
