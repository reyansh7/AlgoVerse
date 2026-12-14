#include <iostream>
#include <utility>

int partition(int* a, int lo, int hi) {
    int pivot = a[hi];
    int i = lo - 1;
    for (int j = lo; j < hi; j++) {
        if (a[j] <= pivot) {
            i++;
            std::swap(a[i], a[j]);
        }
    }
    std::swap(a[i + 1], a[hi]);
    return i + 1;
}

void quick(int* a, int lo, int hi) {
    if (lo >= hi) return;
    int p = partition(a, lo, hi);
    quick(a, lo, p - 1);
    quick(a, p + 1, hi);
}

int main() {
    int arr[] = {33, 15, 10, 41, 7, 22, 15, 3};
    quick(arr, 0, 7);
    for (int x : arr) std::cout << x << " ";
    std::cout << std::endl;
    return 0;
}
