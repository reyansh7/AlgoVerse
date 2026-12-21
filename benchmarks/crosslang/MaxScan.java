public class MaxScan {
  static int maxScan(int[] a) {
    int best = a[0];
    for (int i = 1; i < a.length; i++) {
      if (a[i] > best) best = a[i];
    }
    return best;
  }
  public static void main(String[] args) {
    System.out.println(maxScan(new int[]{3, 1, 4, 1, 5, 9, 2}));
  }
}
