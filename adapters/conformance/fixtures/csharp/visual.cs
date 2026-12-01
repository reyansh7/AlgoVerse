using System;
class Program {
    static void sortInPlace(int[] xs) {
        for (int n = xs.Length; n > 1; n--) {
            for (int i = 0; i < n - 1; i++) {
                if (xs[i] > xs[i + 1]) {
                    int tmp = xs[i];
                    xs[i] = xs[i + 1];
                    xs[i + 1] = tmp;
                }
            }
        }
    }
    static void Main() {
        int[] xs = { 4, 1, 3, 2 };
        sortInPlace(xs);
        Console.WriteLine("[" + string.Join(", ", xs) + "]");
    }
}
