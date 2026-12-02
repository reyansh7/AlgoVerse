class Main {
  static void apply() {
    int[] xs = new int[] {1, 2, 0, 0};
    xs[2] = 3;
    xs[0] = 9;
    System.out.println("[" + xs[0] + ", " + xs[1] + ", " + xs[2] + "]");
  }

  public static void main(String[] args) {
    apply();
  }
}
