#include <iostream>
#include <vector>
int main() {
  int n;
  if (!(std::cin >> n)) return 0;
  std::vector<int> a(n);
  for (int i = 0; i < n; i++) std::cin >> a[i];
  for (int i = 0; i < n; i++) {
    for (int j = 0; j + 1 < n - i; j++) {
      if (a[j] > a[j + 1]) {
        int t = a[j];
        a[j] = a[j + 1];
        a[j + 1] = t;
      }
    }
  }
  for (int i = 0; i < n; i++) {
    if (i) std::cout << ' ';
    std::cout << a[i];
  }
  std::cout << '\n';
}
