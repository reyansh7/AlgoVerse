class TrieNode:
    def __init__(self):
        self.children = {}
        self.end = False


class Trie:
    def __init__(self):
        self.root = TrieNode()

    def insert(self, word):
        node = self.root
        for ch in word:
            if ch not in node.children:
                node.children[ch] = TrieNode()
            node = node.children[ch]
        node.end = True

    def contains(self, word):
        node = self.root
        for ch in word:
            nxt = node.children.get(ch)
            if nxt is None:
                return False
            node = nxt
        return node.end


def main():
    t = Trie()
    for w in ["car", "cat", "dog", "do"]:
        t.insert(w)
    return [t.contains(w) for w in ["car", "ca", "do", "dot"]]
