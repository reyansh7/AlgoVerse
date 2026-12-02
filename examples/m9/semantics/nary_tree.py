class Folder:
    def __init__(self, name):
        self.name = name
        self.kids = []

    def add(self, kid):
        self.kids.append(kid)
        return kid


def total_size(folder, sizes):
    s = sizes.get(folder.name, 0)
    for k in folder.kids:
        s += total_size(k, sizes)
    return s


def main():
    root = Folder("root")
    a = root.add(Folder("a"))
    b = root.add(Folder("b"))
    a.add(Folder("a1"))
    a.add(Folder("a2"))
    b.add(Folder("b1"))
    return total_size(root, {"a1": 4, "a2": 6, "b1": 9, "root": 1})
