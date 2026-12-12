#include <iostream>
using namespace std;

struct ListNode {
    int v;
    ListNode* next;
};

ListNode* push(ListNode* head, int v) {
    return new ListNode{v, head};
}

void print(ListNode* h) {
    while (h) {
        cout << h->v << (h->next ? "->" : "");
        h = h->next;
    }
    cout << "\n";
}

ListNode* removeFromEnd(ListNode* head, int n) {
    ListNode dummy{0, head};
    ListNode *fast = &dummy, *slow = &dummy;
    for (int i = 0; i < n; i++) fast = fast->next;
    while (fast->next) {
        fast = fast->next;
        slow = slow->next;
    }
    ListNode* dead = slow->next;
    slow->next = dead->next;
    delete dead;
    return dummy.next;
}

int main() {
    ListNode* h = nullptr;
    for (int i = 8; i >= 1; i--) h = push(h, i * i);
    print(h);
    h = removeFromEnd(h, 3);
    print(h);
    h = removeFromEnd(h, 7);
    print(h);
    while (h) {
        ListNode* t = h->next;
        delete h;
        h = t;
    }
}
