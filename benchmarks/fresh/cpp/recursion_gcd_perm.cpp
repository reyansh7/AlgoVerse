#include <iostream>
#include <string>

int gcd(int a, int b) {
    if (b == 0) return a;
    return gcd(b, a % b);
}

void permute(std::string s, int k) {
    if (k == (int)s.size()) {
        std::cout << s << " ";
        return;
    }
    for (int i = k; i < (int)s.size(); i++) {
        std::swap(s[k], s[i]);
        permute(s, k + 1);
    }
}

int main() {
    std::cout << gcd(1071, 462) << "\n";
    std::cout << gcd(17, 5) << "\n";
    permute("abcd", 0);
    std::cout << "\n";
}
