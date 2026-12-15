#include <iostream>
#include <vector>
int two_sum(std::vector<int> a, int t) {
  for (int i = 0; i < (int)a.size(); ++i)
    for (int j = i + 1; j < (int)a.size(); ++j)
      if (a[i] + a[j] == t) return i + j;
  return -1;
}
int main() { std::cout << two_sum(std::vector<int>{2, 7, 11, 15}, 9) << "\n"; return 0; }
