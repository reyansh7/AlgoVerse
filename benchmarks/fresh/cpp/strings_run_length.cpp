#include <iostream>
#include <string>

std::string encode(const std::string& s) {
    std::string out;
    for (size_t i = 0; i < s.size();) {
        size_t j = i;
        while (j < s.size() && s[j] == s[i]) j++;
        out += s[i];
        out += std::to_string(j - i);
        i = j;
    }
    return out;
}

std::string decode(const std::string& s) {
    std::string out;
    for (size_t i = 0; i < s.size(); i += 2) out.append(s[i + 1] - '0', s[i]);
    return out;
}

int main() {
    std::string e = encode("aaabccddddd");
    std::cout << e << "\n" << decode(e) << "\n";
}
