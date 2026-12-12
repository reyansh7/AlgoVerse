public class recursion_Ackermann_fail {
    static int ack(int m, int n) {
        if (m == 0) return n + 1;
        if (n == 0) return ack(m - 1, 1);
        return ack(m - 1, ack(m, n - 1));
    }

    static int factorial(int n) {
        return n <= 1 ? 1 : n * factorial(n - 1);
    }

    public static void main(String[] args) {
        System.out.println("ack(2,2)=" + ack(2, 2));
        System.out.println("10!=" + factorial(10));
        int v = ack(1, 3);
        System.out.println("ack(1,3)=" + v);
        if (v != 99) {
            System.out.println("mismatch");
            System.exit(3);
        }
    }
}
