#include <iostream>

int parent[8], rnk[8];

int find(int x) {
    while (parent[x] != x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
    }
    return x;
}

bool unite(int a, int b) {
    a = find(a);
    b = find(b);
    if (a == b) return false;
    if (rnk[a] < rnk[b]) std::swap(a, b);
    parent[b] = a;
    if (rnk[a] == rnk[b]) rnk[a]++;
    return true;
}

int main() {
    for (int i = 0; i < 8; i++) { parent[i] = i; rnk[i] = 0; }
    int edges[][2] = {{0, 1}, {2, 3}, {1, 3}, {4, 5}, {0, 2}, {6, 7}, {5, 6}};
    int comps = 8;
    for (auto& e : edges) {
        bool merged = unite(e[0], e[1]);
        if (merged) comps--;
        std::cout << e[0] << "-" << e[1] << (merged ? " merged" : " redundant") << "\n";
    }
    std::cout << "components: " << comps << "\n";
}
