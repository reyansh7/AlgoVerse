#include <iostream>
using namespace std;

struct T {
    int key;
    T *l, *r;
    T(int k) : key(k), l(nullptr), r(nullptr) {}
};

T* ins(T* t, int k) {
    if (!t) return new T(k);
    if (k < t->key) t->l = ins(t->l, k);
    else t->r = ins(t->r, k);
    return t;
}

void pre(T* t) { if (t) { cout << t->key << " "; pre(t->l); pre(t->r); } }
void in(T* t) { if (t) { in(t->l); cout << t->key << " "; in(t->r); } }
void post(T* t) { if (t) { post(t->l); post(t->r); cout << t->key << " "; } }

int main() {
    T* root = nullptr;
    int keys[] = {8, 3, 10, 1, 6, 14, 4, 7, 13};
    for (int k : keys) root = ins(root, k);
    cout << "pre: "; pre(root); cout << "\n";
    cout << "in: "; in(root); cout << "\n";
    cout << "post: "; post(root); cout << "\n";
}
