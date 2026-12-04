import sys

a, b = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
rows = len(a) + 1
dp = [0] * (len(b) + 1)
for i in range(1, rows):
    prev = 0
    for j in range(1, len(b) + 1):
        saved = dp[j]
        if a[i - 1] == b[j - 1]:
            dp[j] = prev + 1
        elif dp[j] < dp[j - 1]:
            dp[j] = dp[j - 1]
        prev = saved
print(dp[-1])
