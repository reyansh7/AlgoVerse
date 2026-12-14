#include <iostream>
#include <vector>
#include <queue>
#include <functional>
#include <utility>
using namespace std;

using ll = long long;
using Edge = pair<int, int>;

const ll INF = (1LL << 62);

vector<vector<Edge>> graph;
vector<int> outTree, inTree;
int nodes;

void addEdge(int u, int v, int w) {
    graph[u].push_back({v, w});
}

void build(int p, int l, int r) {
    if (l == r) {
        outTree[p] = inTree[p] = l;
        return;
    }

    outTree[p] = ++nodes;
    inTree[p] = ++nodes;

    int m = (l + r) / 2;

    build(2 * p, l, m);
    build(2 * p + 1, m + 1, r);

    for (int c : {2 * p, 2 * p + 1}) {
        addEdge(outTree[p], outTree[c], 0);
        addEdge(inTree[c], inTree[p], 0);
    }
}

void addRange(int p, int l, int r,
              int L, int R, int v, int w, int type) {

    if (r < L || R < l)
        return;

    if (L <= l && r <= R) {
        if (type == 2)
            addEdge(v, outTree[p], w);
        else
            addEdge(inTree[p], v, w);

        return;
    }

    int m = (l + r) / 2;

    addRange(2 * p, l, m, L, R, v, w, type);
    addRange(2 * p + 1, m + 1, r, L, R, v, w, type);
}

vector<ll> dijkstra(int s) {
    vector<ll> dist(nodes + 1, INF);
    vector<int> parent(nodes + 1, -1);
    vector<bool> visited(nodes + 1, false);

    using State = pair<ll, int>;

    priority_queue<
        State,
        vector<State>,
        greater<State>
    > pq;

    dist[s] = 0;
    pq.push({0, s});

    while (!pq.empty()) {
        ll d = pq.top().first;
        int u = pq.top().second;

        pq.pop();

        if (visited[u])
            continue;

        visited[u] = true;

        for (const auto& e : graph[u]) {
            int v = e.first;
            int w = e.second;

            if (d + w < dist[v]) {
                dist[v] = d + w;
                parent[v] = u;

                pq.push({dist[v], v});
            }
        }
    }

    return dist;
}

int main() {
    int n, q, s;

    if (!(cin >> n >> q >> s))
        return 0;

    nodes = n;

    graph.resize(3 * n + 1);
    outTree.resize(4 * n + 5);
    inTree.resize(4 * n + 5);

    build(1, 1, n);

    while (q--) {
        int type, v;
        cin >> type >> v;

        if (type == 1) {
            int u, w;
            cin >> u >> w;

            addEdge(v, u, w);
        } else {
            int l, r, w;
            cin >> l >> r >> w;

            addRange(1, 1, n, l, r, v, w, type);
        }
    }

    vector<ll> dist = dijkstra(s);

    for (int i = 1; i <= n; ++i) {
        if (i > 1)
            cout << ' ';

        cout << (dist[i] == INF ? -1 : dist[i]);
    }

    cout << '\n';

    return 0;
}