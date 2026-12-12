#include <algorithm>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>
using namespace std;

struct Book {
    string title;
    int year;
    vector<string> tags;
};

int main() {
    vector<Book> books = {
        {"Dune", 1965, {"scifi", "classic"}},
        {"Emma", 1815, {"classic", "romance"}},
        {"Neuromancer", 1984, {"scifi", "cyber"}},
        {"Persuasion", 1817, {"romance"}},
    };
    map<string, vector<string>> byTag;
    set<int> decades;
    for (auto& b : books) {
        for (auto& t : b.tags) byTag[t].push_back(b.title);
        decades.insert(b.year / 10 * 10);
    }
    for (auto& kv : byTag) {
        sort(kv.second.begin(), kv.second.end());
        cout << kv.first << ":";
        for (auto& t : kv.second) cout << " " << t;
        cout << "\n";
    }
    for (int d : decades) cout << d << "s ";
    cout << "\n";
}
