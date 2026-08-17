// Educational bubble sort using algoverse::Vec → Trace JSON.
// Build: g++ -I../include -std=c++17 bubble.cpp -o bubble && ./bubble

#include "algoverse/trace.hpp"
#include <iostream>

int main() {
  algoverse::Trace tr("bubble_sort");
  algoverse::Vec a(tr, {5, 4, 3, 2});
  tr.call("bubble_sort", "Begin");
  const int n = static_cast<int>(a.size());
  for (int i = 0; i < n - 1; ++i) {
    for (int j = 0; j < n - i - 1; ++j) {
      a.compare_at(j, j + 1);
      if (a[j] > a[j + 1]) a.swap_at(j, j + 1);
    }
  }
  tr.return_("bubble_sort");
  tr.save("bubble_cpp.trace.json");
  std::cout << "wrote bubble_cpp.trace.json\n";
  return 0;
}
