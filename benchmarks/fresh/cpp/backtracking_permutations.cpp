#include <iostream>
#include <vector>
using namespace std;

vector<vector<int>> results;

void go(vector<int>& cur, vector<bool>& used, const vector<int>& nums) {
    if (cur.size() == nums.size()) {
        results.push_back(cur);
        return;
    }
    for (size_t i = 0; i < nums.size(); i++) {
        if (used[i]) continue;
        used[i] = true;
        cur.push_back(nums[i]);
        go(cur, used, nums);
        cur.pop_back();
        used[i] = false;
    }
}

int main() {
    vector<int> nums = {1, 2, 3, 4};
    vector<int> cur;
    vector<bool> used(nums.size(), false);
    go(cur, used, nums);
    cout << results.size() << " permutations\n";
    for (int i = 0; i < 5; i++) {
        for (int x : results[i]) cout << x;
        cout << "\n";
    }
}
