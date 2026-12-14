#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> lines;
    std::string line;
    while (std::getline(std::cin, line)) lines.push_back(line);
    for (size_t i = lines.size(); i-- > 0;) {
        std::string r = lines[i];
        std::reverse(r.begin(), r.end());
        std::cout << i + 1 << ": " << r << "\n";
    }
    std::cout << lines.size() << " lines\n";
}
