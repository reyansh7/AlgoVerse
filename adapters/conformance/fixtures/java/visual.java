class Main {
  static void sortInPlace(int[] xs) {
    for (int n = xs.length; n > 1; n--) {
      for (int i = 0; i < n - 1; i++) {
        if (xs[i] > xs[i + 1]) {
          int tmp = xs[i];
          xs[i] = xs[i + 1];
          xs[i + 1] = tmp;
        }
      }
    }
  }

  public static void main(String[] args) {
    int[] xs = new int[] {4, 1, 3, 2};
    sortInPlace(xs);
    System.out.println("[" + xs[0] + ", " + xs[1] + ", " + xs[2] + ", " + xs[3] + "]");
  }
}
