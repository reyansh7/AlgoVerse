def knapsack(weights, values, cap):
    n = len(weights)
    dp = [[0] * (cap + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        for w in range(cap + 1):
            dp[i][w] = dp[i - 1][w]
            if weights[i - 1] <= w:
                cand = dp[i - 1][w - weights[i - 1]] + values[i - 1]
                if cand > dp[i][w]:
                    dp[i][w] = cand
    chosen = []
    w = cap
    for i in range(n, 0, -1):
        if dp[i][w] != dp[i - 1][w]:
            chosen.append(i - 1)
            w -= weights[i - 1]
    return dp[n][cap], chosen[::-1]


print(knapsack([1, 3, 4, 5], [1, 4, 5, 7], 7))
