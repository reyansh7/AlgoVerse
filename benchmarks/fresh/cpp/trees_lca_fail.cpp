#include <iostream>

struct Node {
    int v;
    Node *left, *right;
};

Node pool[9];

Node* lca(Node* root, int a, int b) {
    if (!root) return nullptr;
    if (a < root->v && b < root->v) return lca(root->left, a, b);
    if (a > root->v && b > root->v) return lca(root->right, a, b);
    return root;
}

int depth(Node* root, int k) {
    int d = 0;
    while (root && root->v != k) {
        root = k < root->v ? root->left : root->right;
        d++;
    }
    return root ? d : -1;
}

int main() {
    int vals[] = {20, 10, 30, 5, 15, 25, 35, 12, 17};
    for (int i = 0; i < 9; i++) pool[i] = {vals[i], nullptr, nullptr};
    pool[0].left = &pool[1]; pool[0].right = &pool[2];
    pool[1].left = &pool[3]; pool[1].right = &pool[4];
    pool[2].left = &pool[5]; pool[2].right = &pool[6];
    pool[4].left = &pool[7]; pool[4].right = &pool[8];
    Node* a = lca(&pool[0], 12, 17);
    Node* b = lca(&pool[0], 5, 35);
    std::cout << "lca(12,17)=" << a->v << " lca(5,35)=" << b->v << "\n";
    int d = depth(&pool[0], 99);
    std::cout << "depth(99)=" << d << "\n";
    if (d < 0) return 3;
    return 0;
}
