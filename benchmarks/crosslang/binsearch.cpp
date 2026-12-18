#include <iostream>
#include <vector>
int binsearch(std::vector<int> a, int t) {
  int lo = 0, hi = (int)a.size() - 1;
  while (lo <= hi) {
    int mid = (lo + hi) / 2;
    if (a[mid] == t) return mid;
    if (a[mid] < t) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}
int main() {
  std::cout << binsearch(std::vector<int>{1, 3, 5, 7, 9, 11}, 7) << "\n";
  return 0;
}
