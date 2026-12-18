public class BinSearch {
  static int binsearch(int[] a, int t) {
    int lo = 0, hi = a.length - 1;
    while (lo <= hi) {
      int mid = (lo + hi) / 2;
      if (a[mid] == t) return mid;
      if (a[mid] < t) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }
  public static void main(String[] args) {
    System.out.println(binsearch(new int[]{1, 3, 5, 7, 9, 11}, 7));
  }
}
