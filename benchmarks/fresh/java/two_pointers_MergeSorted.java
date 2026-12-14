import java.util.Arrays;

public class two_pointers_MergeSorted {
    public static void main(String[] args) {
        int[] a = {1, 4, 6, 9, 12};
        int[] b = {2, 3, 7, 10, 11, 15};
        int[] out = new int[a.length + b.length];
        int i = 0, j = 0, k = 0;
        while (i < a.length && j < b.length) {
            out[k++] = a[i] <= b[j] ? a[i++] : b[j++];
        }
        while (i < a.length) out[k++] = a[i++];
        while (j < b.length) out[k++] = b[j++];
        System.out.println(Arrays.toString(out));
    }
}
