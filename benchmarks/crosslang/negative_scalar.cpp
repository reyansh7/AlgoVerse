#include <iostream>
int f(int x) { int y = x + 1; int z = y * 2; return z; }
int main() { std::cout << f(3) << "\n"; return 0; }
