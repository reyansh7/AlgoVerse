#include <iostream>
#include <vector>

int maxSubarray(const std::vector<int>& a, int& lo, int& hi) {
    int best = a[0], cur = a[0], start = 0;
    lo = hi = 0;
    for (size_t i = 1; i < a.size(); i++) {
        if (cur < 0) {
            cur = a[i];
            start = (int)i;
        } else {
            cur += a[i];
        }
        if (cur > best) {
            best = cur;
            lo = start;
            hi = (int)i;
        }
    }
    return best;
}

int main() {
    std::vector<int> v = {-2, 1, -3, 4, -1, 2, 1, -5, 4};
    int lo, hi;
    int b = maxSubarray(v, lo, hi);
    std::cout << "best " << b << " from " << lo << " to " << hi << "\n";
    return 0;
}
