#include <algorithm>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>
using namespace std;

int main() {
    string s = "the sky is blue today";
    istringstream in(s);
    vector<string> words;
    string w;
    while (in >> w) words.push_back(w);
    reverse(words.begin(), words.end());
    string out;
    for (size_t i = 0; i < words.size(); i++) {
        if (i) out += ' ';
        out += words[i];
    }
    cout << out << "\n";
    for (auto& x : words) {
        reverse(x.begin(), x.end());
        cout << x << " ";
    }
    cout << "\n";
}
