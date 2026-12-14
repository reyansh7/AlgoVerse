#include <iostream>
#include <vector>
using namespace std;

int main() {
    int g[3][4] = {{1, 2, 3, 4}, {5, 6, 7, 8}, {9, 10, 11, 12}};
    int top = 0, bot = 2, left = 0, right = 3;
    vector<int> out;
    while (top <= bot && left <= right) {
        for (int j = left; j <= right; j++) out.push_back(g[top][j]);
        top++;
        for (int i = top; i <= bot; i++) out.push_back(g[i][right]);
        right--;
        if (top <= bot) {
            for (int j = right; j >= left; j--) out.push_back(g[bot][j]);
            bot--;
        }
        if (left <= right) {
            for (int i = bot; i >= top; i--) out.push_back(g[i][left]);
            left++;
        }
    }
    for (int x : out) cout << x << " ";
    cout << endl;
}
