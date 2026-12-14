#include <iostream>
#include <map>
#include <unordered_map>
#include <vector>
using namespace std;

int main() {
    vector<int> a = {4, 1, 2, 4, 3, 1, 4, 2, 9, 9};
    unordered_map<int, int> freq;
    for (int x : a) freq[x]++;
    map<int, int> ordered(freq.begin(), freq.end());
    for (auto& kv : ordered) cout << kv.first << ": " << kv.second << "\n";
    int best = -1, bestc = 0;
    for (auto& kv : ordered)
        if (kv.second > bestc) { best = kv.first; bestc = kv.second; }
    cout << "mode " << best << " x" << bestc << "\n";
}
