"""M5 example: custom objects with no specialised structure — generic fallback."""
from algoverse import trace


class Point:
    def __init__(self, x, y):
        self.x = x
        self.y = y

    def step(self, dx, dy):
        self.x += dx
        self.y += dy
        return self.x, self.y


@trace
def walk(path):
    at = Point(0, 0)
    trail = []
    for dx, dy in path:
        trail.append(at.step(dx, dy))
    return trail


if __name__ == "__main__":
    print(walk([(1, 0), (0, 2), (-1, 1), (2, -1)]))
