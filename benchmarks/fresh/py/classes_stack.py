class Stack:
    def __init__(self):
        self.items = []

    def push(self, x):
        self.items.append(x)

    def pop(self):
        return self.items.pop()

    def peek(self):
        return self.items[-1]

    def empty(self):
        return not self.items


def balanced(expr):
    st = Stack()
    pairs = {")": "(", "]": "[", "}": "{"}
    for ch in expr:
        if ch in "([{":
            st.push(ch)
        elif ch in pairs:
            if st.empty() or st.pop() != pairs[ch]:
                return False
    return st.empty()


for e in ["{[()]}", "([)]", "((", "a(b)c"]:
    print(e, balanced(e))
