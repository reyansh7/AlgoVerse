#include <iostream>
#include <vector>

void insertionSort(std::vector<int>& a) {
    for (size_t i = 1; i < a.size(); i++) {
        int key = a[i];
        int j = (int)i - 1;
        while (j >= 0 && a[j] > key) {
            a[j + 1] = a[j];
            j--;
        }
        a[j + 1] = key;
    }
}

int main() {
    std::vector<int> a = {9, 4, 7, 1, 8, 2, 6};
    insertionSort(a);
    for (int x : a) std::cout << x << ' ';
    std::cout << '\n';
}
