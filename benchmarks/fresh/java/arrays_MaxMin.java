public class arrays_MaxMin {
    static int[] minMax(int[] a) {
        int mn = a[0], mx = a[0];
        for (int i = 1; i < a.length; i++) {
            if (a[i] < mn) mn = a[i];
            if (a[i] > mx) mx = a[i];
        }
        return new int[] {mn, mx};
    }

    public static void main(String[] args) {
        int[] data = {14, -3, 27, 8, 0, 19, -11, 6};
        int[] r = minMax(data);
        System.out.println("min=" + r[0] + " max=" + r[1]);
        int evens = 0;
        for (int x : data) if (x % 2 == 0) evens++;
        System.out.println("evens=" + evens);
    }
}
