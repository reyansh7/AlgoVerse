import java.util.Arrays;

public class sorting_CountingSort {
    static int[] countingSort(int[] a, int max) {
        int[] count = new int[max + 1];
        for (int x : a) count[x]++;
        int[] out = new int[a.length];
        int k = 0;
        for (int v = 0; v <= max; v++) {
            while (count[v]-- > 0) out[k++] = v;
        }
        return out;
    }

    public static void main(String[] args) {
        int[] a = {4, 2, 2, 8, 3, 3, 1, 0, 8};
        System.out.println(Arrays.toString(countingSort(a, 8)));
    }
}
