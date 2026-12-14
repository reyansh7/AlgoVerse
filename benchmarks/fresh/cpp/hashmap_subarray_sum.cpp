#include <iostream>
#include <unordered_map>
#include <vector>

int main() {
    std::vector<int> a = {1, 2, 3, -2, 5, 1, -4, 3};
    int k = 5;
    std::unordered_map<int, int> seen;
    seen[0] = 1;
    int sum = 0, count = 0;
    for (int x : a) {
        sum += x;
        auto it = seen.find(sum - k);
        if (it != seen.end()) count += it->second;
        seen[sum]++;
        std::cout << "prefix " << sum << " count " << count << "\n";
    }
    std::cout << "subarrays with sum " << k << ": " << count << "\n";
}
