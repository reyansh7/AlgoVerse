#include <algorithm>
#include <iostream>
#include <vector>
using namespace std;

int main() {
    vector<int> a = {-4, -1, -1, 0, 1, 2, 3};
    sort(a.begin(), a.end());
    int n = a.size();
    for (int i = 0; i < n - 2; i++) {
        if (i > 0 && a[i] == a[i - 1]) continue;
        int l = i + 1, r = n - 1;
        while (l < r) {
            int s = a[i] + a[l] + a[r];
            if (s == 0) {
                cout << a[i] << " " << a[l] << " " << a[r] << "\n";
                l++;
                while (l < r && a[l] == a[l - 1]) l++;
            } else if (s < 0) {
                l++;
            } else {
                r--;
            }
        }
    }
    return 0;
}
