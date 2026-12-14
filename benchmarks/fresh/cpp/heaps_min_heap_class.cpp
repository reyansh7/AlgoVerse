#include <iostream>
#include <vector>

class MinHeap {
    std::vector<int> d;

public:
    void push(int x) {
        d.push_back(x);
        size_t i = d.size() - 1;
        while (i > 0 && d[(i - 1) / 2] > d[i]) {
            std::swap(d[(i - 1) / 2], d[i]);
            i = (i - 1) / 2;
        }
    }
    int pop() {
        int top = d[0];
        d[0] = d.back();
        d.pop_back();
        size_t i = 0;
        for (;;) {
            size_t l = 2 * i + 1, r = l + 1, m = i;
            if (l < d.size() && d[l] < d[m]) m = l;
            if (r < d.size() && d[r] < d[m]) m = r;
            if (m == i) break;
            std::swap(d[i], d[m]);
            i = m;
        }
        return top;
    }
    bool empty() const { return d.empty(); }
};

int main() {
    MinHeap h;
    for (int x : {9, 5, 7, 2, 8, 1, 6}) h.push(x);
    while (!h.empty()) std::cout << h.pop() << " ";
    std::cout << "\n";
}
