import sys
s = [ch.lower() for ch in sys.stdin.read() if ch.isalnum()]
print(1 if s == s[::-1] else 0)
