#include <functional>
#include <iostream>
#include <queue>
#include <vector>
using namespace std;

int main() {
    priority_queue<int> maxh;
    priority_queue<int, vector<int>, greater<int>> minh;
    int data[] = {15, 4, 23, 8, 16, 42, 1};
    for (int x : data) {
        maxh.push(x);
        minh.push(x);
    }
    cout << "max order:";
    while (!maxh.empty()) {
        cout << " " << maxh.top();
        maxh.pop();
    }
    cout << "\nmin order:";
    for (int i = 0; i < 4; i++) {
        cout << " " << minh.top();
        minh.pop();
    }
    cout << "\nleft " << minh.size() << "\n";
}
