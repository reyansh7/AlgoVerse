#include <iostream>
#include <vector>

int minLen(const std::vector<int>& a, int target) {
    int left = 0, sum = 0, best = 1000;
    for (int right = 0; right < (int)a.size(); right++) {
        sum += a[right];
        while (sum >= target) {
            if (right - left + 1 < best) best = right - left + 1;
            sum -= a[left++];
        }
    }
    return best == 1000 ? 0 : best;
}

int main() {
    std::vector<int> a = {2, 3, 1, 2, 4, 3, 7, 1};
    std::cout << minLen(a, 7) << "\n";
    std::cout << minLen(a, 15) << "\n";
    std::cout << minLen(a, 100) << "\n";
}
