import java.util.Scanner;

public class Main {
  public static void main(String[] args) {
    Scanner in = new Scanner(System.in);
    int n = in.nextInt();
    int[] a = new int[n];
    for (int i = 0; i < n; i++) a[i] = in.nextInt();
    for (int i = 0; i < n; i++) {
      for (int j = 0; j + 1 < n - i; j++) {
        if (a[j] > a[j + 1]) {
          int t = a[j];
          a[j] = a[j + 1];
          a[j + 1] = t;
        }
      }
    }
    for (int i = 0; i < n; i++) {
      if (i > 0) System.out.print(' ');
      System.out.print(a[i]);
    }
    System.out.println();
  }
}
