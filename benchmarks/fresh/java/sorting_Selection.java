import java.util.Arrays;

public class sorting_Selection {
    public static void main(String[] args) {
        int[] a = {64, 25, 12, 22, 11, 90, 3};
        for (int i = 0; i < a.length - 1; i++) {
            int min = i;
            for (int j = i + 1; j < a.length; j++) {
                if (a[j] < a[min]) min = j;
            }
            int t = a[i];
            a[i] = a[min];
            a[min] = t;
            System.out.println("step " + i + ": " + Arrays.toString(a));
        }
    }
}
