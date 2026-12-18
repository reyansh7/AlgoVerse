public class Alias {
  static class Node { int v; Node next; Node(int x) { v = x; } }
  static int build() {
    Node a = new Node(1);
    Node b = new Node(2);
    a.next = b;
    Node alias = a;
    alias.next.v = 9;
    return a.next.v;
  }
  public static void main(String[] args) { System.out.println(build()); }
}
