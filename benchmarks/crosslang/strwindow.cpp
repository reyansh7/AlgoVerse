#include <iostream>
#include <string>
bool window(std::string s) {
  int left = 0, right = (int)s.size() - 1;
  while (left < right) {
    if (s[left] != s[right]) return false;
    left++; right--;
  }
  return true;
}
int main() { std::cout << (window("racecar") ? "True" : "False") << "\n"; return 0; }
