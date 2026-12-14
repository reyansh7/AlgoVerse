import java.util.Arrays;

public class BubbleSort {
    static void sort(int[] a) {
        for (int i = 0; i < a.length - 1; i++) {
            for (int j = 0; j < a.length - 1 - i; j++) {
                if (a[j] > a[j + 1]) {
                    int held = a[j];
                    a[j] = a[j + 1];
                    a[j + 1] = held;
                }
            }
        }
    }

    public static void main(String[] args) {
        int[] values = {5, 2, 4, 1, 3};
        sort(values);
        System.out.println(Arrays.toString(values));
    }
}
