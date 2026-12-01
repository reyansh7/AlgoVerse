class Main {
  static int boom() {
    try {
      throw new RuntimeException("nope");
    } catch (RuntimeException e) {
      return 1;
    }
  }

  public static void main(String[] args) {
    System.out.println(boom());
  }
}
