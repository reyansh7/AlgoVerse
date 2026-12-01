#include <iostream>
#include <stdexcept>

int boom() {
  try {
    throw std::runtime_error("nope");
  } catch (const std::exception&) {
    return 1;
  }
}

int main() {
  std::cout << boom() << std::endl;
  return 0;
}
