#include <iostream>
#include <queue>
#include <unordered_map>
#include <unordered_set>
#include <vector>
/** Reachability over unordered_map adjacency — unfamiliar to the held-out corpus. */
bool reach(const std::unordered_map<int, std::vector<int>>& adj, int start, int goal) {
    std::unordered_set<int> seen{start};
    std::queue<int> q;
    q.push(start);
    while (!q.empty()) {
        int u = q.front();
        q.pop();
        if (u == goal) return true;
        auto it = adj.find(u);
        if (it == adj.end()) continue;
        for (int v : it->second) {
            if (seen.insert(v).second) q.push(v);
        }
    }
    return false;
}
int main() {
    std::unordered_map<int, std::vector<int>> adj{
        {0, {1, 2}}, {1, {3}}, {2, {3}}, {3, {}}};
    std::cout << (reach(adj, 0, 3) ? 1 : 0) << "\n";
    std::cout << (reach(adj, 3, 0) ? 1 : 0) << "\n";
}
