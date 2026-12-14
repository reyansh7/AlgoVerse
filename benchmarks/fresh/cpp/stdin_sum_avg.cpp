#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    long sum = 0;
    for (int i = 0; i < n; i++) {
        std::cin >> v[i];
        sum += v[i];
    }
    std::cout << "n=" << n << " sum=" << sum << " avg=" << (double)sum / n << "\n";
    int above = 0;
    for (int x : v)
        if (x * n > sum) above++;
    std::cout << "above average: " << above << "\n";
}
