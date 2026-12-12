#include <deque>
#include <iostream>
#include <vector>
using namespace std;

int main() {
    vector<int> a = {1, 3, -1, -3, 5, 3, 6, 7, 2, 4};
    int k = 4;
    deque<int> dq;
    for (int i = 0; i < (int)a.size(); i++) {
        while (!dq.empty() && dq.front() <= i - k) dq.pop_front();
        while (!dq.empty() && a[dq.back()] < a[i]) dq.pop_back();
        dq.push_back(i);
        if (i >= k - 1) cout << "window ending " << i << " max " << a[dq.front()] << "\n";
    }
}
