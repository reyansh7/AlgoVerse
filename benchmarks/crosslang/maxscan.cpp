#include <iostream>
#include <vector>
int max_scan(std::vector<int> a) {
  int best = a[0];
  for (int i = 1; i < (int)a.size(); ++i) {
    if (a[i] > best) best = a[i];
  }
  return best;
}
int main() {
  std::cout << max_scan(std::vector<int>{3, 1, 4, 1, 5, 9, 2}) << "\n";
  return 0;
}
