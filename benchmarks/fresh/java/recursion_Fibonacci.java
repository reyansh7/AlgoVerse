public class recursion_Fibonacci {
    static int calls = 0;

    static int fib(int n) {
        calls++;
        if (n <= 1) return n;
        return fib(n - 1) + fib(n - 2);
    }

    static String binary(int n) {
        if (n < 2) return String.valueOf(n);
        return binary(n / 2) + (n % 2);
    }

    public static void main(String[] args) {
        System.out.println("fib(10)=" + fib(10) + " calls=" + calls);
        System.out.println(binary(37));
    }
}
