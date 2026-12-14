#include <iostream>

class RingQueue {
    int buf[4];
    int head = 0, count = 0;

public:
    bool push(int x) {
        if (count == 4) return false;
        buf[(head + count) % 4] = x;
        count++;
        return true;
    }
    int pop() {
        int v = buf[head];
        head = (head + 1) % 4;
        count--;
        return v;
    }
    int size() const { return count; }
};

int main() {
    RingQueue q;
    int rejected = 0;
    for (int i = 1; i <= 6; i++) {
        if (!q.push(i * 11)) rejected++;
    }
    std::cout << "size " << q.size() << " rejected " << rejected << "\n";
    while (q.size() > 0) std::cout << q.pop() << " ";
    std::cout << "\n";
    return rejected > 0 ? 3 : 0;
}
