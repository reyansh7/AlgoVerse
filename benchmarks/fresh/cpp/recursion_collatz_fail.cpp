#include <iostream>

int steps(long n, int depth) {
    if (n == 1) return depth;
    if (n % 2 == 0) return steps(n / 2, depth + 1);
    return steps(3 * n + 1, depth + 1);
}

int sumTo(int n) { return n == 0 ? 0 : n + sumTo(n - 1); }

int main() {
    int s = steps(6, 0);
    std::cout << "collatz(6) steps " << s << "\n";
    std::cout << "sumTo(10) " << sumTo(10) << "\n";
    if (s != 9) {
        std::cout << "unexpected\n";
        return 3;
    }
    std::cout << "ok but exiting with 3 anyway\n";
    return 3;
}
