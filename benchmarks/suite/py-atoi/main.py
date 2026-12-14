import sys
s = sys.stdin.read().strip()
i = 0
while i < len(s) and s[i] == " ":
    i += 1
sign = 1
if i < len(s) and s[i] in "+-":
    sign = -1 if s[i] == "-" else 1
    i += 1
n = 0
while i < len(s) and s[i].isdigit():
    n = n * 10 + int(s[i])
    i += 1
print(sign * n)
