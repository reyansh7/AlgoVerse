#include <iostream>

void go() {
  int xs[4] = {1, 2, 0, 0};
  xs[2] = 3;
  xs[0] = 9;
  std::cout << "[" << xs[0] << ", " << xs[1] << ", " << xs[2] << "]" << std::endl;
}

int main() {
  go();
  return 0;
}
