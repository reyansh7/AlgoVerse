#include <iostream>
#include <vector>

int minCoins(const std::vector<int>& coins, int amount) {
    std::vector<int> dp(amount + 1, 999);
    dp[0] = 0;
    for (int a = 1; a <= amount; a++) {
        for (int c : coins) {
            if (c <= a && dp[a - c] + 1 < dp[a]) dp[a] = dp[a - c] + 1;
        }
    }
    return dp[amount] >= 999 ? -1 : dp[amount];
}

long ways(const std::vector<int>& coins, int amount) {
    std::vector<long> w(amount + 1, 0);
    w[0] = 1;
    for (int c : coins)
        for (int a = c; a <= amount; a++) w[a] += w[a - c];
    return w[amount];
}

int main() {
    std::vector<int> coins = {1, 5, 6, 9};
    std::cout << minCoins(coins, 11) << "\n";
    std::cout << minCoins({4, 7}, 5) << "\n";
    std::cout << ways(coins, 20) << "\n";
}
