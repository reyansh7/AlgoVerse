from algoverse import trace

class Solution:
    @trace(open=True)
    def firstMatchingIndex(self, s: str) -> int:
        n = len(s)
        for i in range(n // 2 + 1):
            if s[i] == s[n - i - 1]:
                return i
        return -1

if __name__ == "__main__":
    s = input("Enter string: ")
    result = Solution().firstMatchingIndex(s)
    print(result)