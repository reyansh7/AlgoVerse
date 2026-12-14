#include <iostream>

struct Node {
    int val;
    Node* next;
    Node(int v) : val(v), next(nullptr) {}
};

bool hasCycle(Node* head) {
    Node *slow = head, *fast = head;
    while (fast && fast->next) {
        slow = slow->next;
        fast = fast->next->next;
        if (slow == fast) return true;
    }
    return false;
}

int main() {
    Node* nodes[6];
    for (int i = 0; i < 6; i++) nodes[i] = new Node(i * 10);
    for (int i = 0; i < 5; i++) nodes[i]->next = nodes[i + 1];
    std::cout << "cycle? " << hasCycle(nodes[0]) << "\n";
    nodes[5]->next = nodes[2];
    std::cout << "cycle? " << hasCycle(nodes[0]) << "\n";
    nodes[5]->next = nullptr;
    for (Node* p = nodes[0]; p; p = p->next) std::cout << p->val << " ";
    std::cout << "\n";
    for (int i = 0; i < 6; i++) delete nodes[i];
    return 0;
}
