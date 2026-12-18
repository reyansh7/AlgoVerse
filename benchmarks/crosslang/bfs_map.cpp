#include <iostream>
#include <queue>
#include <unordered_map>
#include <vector>

int bfs(std::unordered_map<int, std::vector<int>> adj, int start) {
  std::unordered_map<int, char> seen;
  std::queue<int> q;
  seen[start] = 1;
  q.push(start);
  int order = 0;
  while (!q.empty()) {
    int u = q.front();
    q.pop();
    order++;
    auto it = adj.find(u);
    if (it == adj.end()) continue;
    for (int v : it->second) {
      if (!seen.count(v)) {
        seen[v] = 1;
        q.push(v);
      }
    }
  }
  return order;
}

int main() {
  // Build via inserts so the adapter can publish nested vector values
  // (initializer-list dumps of unordered_map<vector> are not printable wholes).
  std::unordered_map<int, std::vector<int>> adj;
  adj[0] = {1, 2};
  adj[1] = {0, 3};
  adj[2] = {0};
  adj[3] = {1};
  std::cout << bfs(adj, 0) << std::endl;
  return 0;
}
