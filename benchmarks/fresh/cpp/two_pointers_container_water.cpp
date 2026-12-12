#include <algorithm>
#include <iostream>
#include <vector>

int maxArea(const std::vector<int>& h) {
    int l = 0, r = (int)h.size() - 1, best = 0;
    while (l < r) {
        int area = std::min(h[l], h[r]) * (r - l);
        best = std::max(best, area);
        if (h[l] < h[r]) l++; else r--;
    }
    return best;
}

int main() {
    std::vector<int> h = {1, 8, 6, 2, 5, 4, 8, 3, 7};
    std::cout << "max area: " << maxArea(h) << "\n";
}
