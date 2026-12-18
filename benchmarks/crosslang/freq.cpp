#include <iostream>
#include <map>
#include <vector>
int freq(std::vector<int> xs) {
  std::map<int, int> counts;
  for (int x : xs) counts[x] = counts[x] + 1;
  return counts[2];
}
int main() { std::cout << freq(std::vector<int>{1, 2, 2, 3, 2, 4}) << "\n"; return 0; }
