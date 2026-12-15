#include <iostream>
#include <deque>
/** Rotate a ring buffer until the front matches the target; not in the training suite. */
int rotate(std::deque<int> ring, int target) {
    int steps = 0;
    while (!ring.empty() && ring.front() != target) {
        int x = ring.front();
        ring.pop_front();
        ring.push_back(x);
        steps++;
        if (steps > (int)ring.size() + 2) break;
    }
    return steps;
}
int main() {
    std::cout << rotate({3, 1, 4, 1, 5, 9}, 5) << "\n";
    std::cout << rotate({2, 7, 1}, 1) << "\n";
}
