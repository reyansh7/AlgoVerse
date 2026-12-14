#include <iostream>
#include <queue>
#include <utility>
#include <vector>
using namespace std;

int main() {
    int n = 6;
    vector<vector<pair<int, int>>> g(n);
    auto edge = [&](int a, int b, int w) {
        g[a].push_back({b, w});
        g[b].push_back({a, w});
    };
    edge(0, 1, 7); edge(0, 2, 9); edge(0, 5, 14);
    edge(1, 2, 10); edge(1, 3, 15); edge(2, 3, 11);
    edge(2, 5, 2); edge(3, 4, 6); edge(4, 5, 9);
    vector<int> dist(n, 1000000);
    priority_queue<pair<int, int>, vector<pair<int, int>>, greater<pair<int, int>>> pq;
    dist[0] = 0;
    pq.push({0, 0});
    while (!pq.empty()) {
        auto [d, u] = pq.top();
        pq.pop();
        if (d > dist[u]) continue;
        for (auto [v, w] : g[u]) {
            if (d + w < dist[v]) {
                dist[v] = d + w;
                pq.push({dist[v], v});
            }
        }
    }
    for (int i = 0; i < n; i++) cout << "dist[" << i << "]=" << dist[i] << "\n";
}
