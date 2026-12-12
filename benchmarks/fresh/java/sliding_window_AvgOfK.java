public class sliding_window_AvgOfK {
    public static void main(String[] args) {
        int[] a = {1, 3, 2, 6, -1, 4, 1, 8, 2};
        int k = 5;
        double[] avgs = new double[a.length - k + 1];
        int sum = 0;
        for (int i = 0; i < a.length; i++) {
            sum += a[i];
            if (i >= k) sum -= a[i - k];
            if (i >= k - 1) avgs[i - k + 1] = sum / (double) k;
        }
        for (double d : avgs) System.out.println(d);
    }
}
