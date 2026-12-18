#include <iostream>
#include <queue>
#include <vector>

int bfs(const std::vector<std::vector<int>>& adj, int start) {
  std::vector<char> seen(adj.size(), 0);
  std::queue<int> q;
  seen[start] = 1;
  q.push(start);
  int order = 0;
  while (!q.empty()) {
    int u = q.front();
    q.pop();
    order++;
    for (int v : adj[u]) {
      if (!seen[v]) {
        seen[v] = 1;
        q.push(v);
      }
    }
  }
  return order;
}

int main() {
  std::vector<std::vector<int>> adj = {{1, 2}, {0, 3}, {0}, {1}};
  std::cout << bfs(adj, 0) << std::endl;
  return 0;
}
