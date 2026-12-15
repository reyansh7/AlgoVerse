public class TwoSum {
  static int twoSum(int[] a, int t) {
    for (int i = 0; i < a.length; i++)
      for (int j = i + 1; j < a.length; j++)
        if (a[i] + a[j] == t) return i + j;
    return -1;
  }
  public static void main(String[] args) { System.out.println(twoSum(new int[]{2, 7, 11, 15}, 9)); }
}
