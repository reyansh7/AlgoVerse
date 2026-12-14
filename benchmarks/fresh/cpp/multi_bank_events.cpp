#include <iostream>
#include <queue>
#include <stack>
#include <string>
#include <unordered_map>
#include <vector>
using namespace std;

struct Event {
    string who;
    int delta;
};

int main() {
    queue<Event> q;
    q.push({"ann", 50});
    q.push({"bob", 20});
    q.push({"ann", -30});
    q.push({"cy", 5});
    q.push({"bob", -25});
    unordered_map<string, int> bal;
    stack<Event> undo;
    vector<string> rejected;
    while (!q.empty()) {
        Event e = q.front();
        q.pop();
        if (bal[e.who] + e.delta < 0) {
            rejected.push_back(e.who);
            continue;
        }
        bal[e.who] += e.delta;
        undo.push(e);
    }
    cout << "ann=" << bal["ann"] << " bob=" << bal["bob"] << " cy=" << bal["cy"] << "\n";
    cout << "rejected " << rejected.size() << "\n";
    Event last = undo.top();
    bal[last.who] -= last.delta;
    cout << "undo " << last.who << " -> " << bal[last.who] << "\n";
}
