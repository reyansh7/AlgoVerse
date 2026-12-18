#include <iostream>
struct Node { int v; Node* next; Node(int x): v(x), next(nullptr) {} };
int build() {
  Node* a = new Node(1);
  Node* b = new Node(2);
  a->next = b;
  Node* alias = a;
  alias->next->v = 9;
  int out = a->next->v;
  delete b; delete a;
  return out;
}
int main() { std::cout << build() << "\n"; return 0; }
