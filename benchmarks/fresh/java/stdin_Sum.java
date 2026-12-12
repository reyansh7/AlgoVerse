import java.util.Scanner;

public class stdin_Sum {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();
        int sum = 0, product = 1;
        for (int i = 0; i < n; i++) {
            int x = sc.nextInt();
            sum += x;
            product *= x;
        }
        System.out.println("sum=" + sum);
        System.out.println("product=" + product);
    }
}
