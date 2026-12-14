#include <iostream>
using namespace std;

int maze[5][5] = {
    {0, 0, 1, 0, 0},
    {1, 0, 1, 0, 1},
    {0, 0, 0, 0, 0},
    {0, 1, 1, 1, 0},
    {0, 0, 0, 1, 0}};
bool vis[5][5];
int pathR[30], pathC[30];

bool solve(int r, int c, int len) {
    if (r < 0 || c < 0 || r > 4 || c > 4 || maze[r][c] == 1 || vis[r][c]) return false;
    vis[r][c] = true;
    pathR[len] = r;
    pathC[len] = c;
    if (r == 4 && c == 4) {
        for (int i = 0; i <= len; i++) cout << "(" << pathR[i] << "," << pathC[i] << ") ";
        cout << "\n";
        return true;
    }
    if (solve(r + 1, c, len + 1) || solve(r, c + 1, len + 1) ||
        solve(r - 1, c, len + 1) || solve(r, c - 1, len + 1))
        return true;
    vis[r][c] = false;
    return false;
}

int main() {
    bool ok = solve(0, 0, 0);
    cout << (ok ? "found" : "none") << endl;
}
