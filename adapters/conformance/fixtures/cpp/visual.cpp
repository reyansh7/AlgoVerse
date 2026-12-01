#include <iostream>

void sortInPlace(int *xs, int n) {
  int len;
  int i;
  for (len = n; len > 1; len--) {
    for (i = 0; i < len - 1; i++) {
      if (xs[i] > xs[i + 1]) {
        int tmp = xs[i];
        xs[i] = xs[i + 1];
        xs[i + 1] = tmp;
      }
    }
  }
}

int main() {
  int xs[4] = {4, 1, 3, 2};
  sortInPlace(xs, 4);
  std::cout << "[" << xs[0] << ", " << xs[1] << ", " << xs[2] << ", " << xs[3] << "]" << std::endl;
  return 0;
}
