import java.util.Arrays;

public class dp_ClimbStairs {
    public static void main(String[] args) {
        int n = 10;
        long[] ways = new long[n + 1];
        ways[0] = 1;
        ways[1] = 1;
        for (int i = 2; i <= n; i++) ways[i] = ways[i - 1] + ways[i - 2];
        System.out.println(Arrays.toString(ways));
        int[] cost = {10, 15, 20, 5, 30, 10};
        int[] best = new int[cost.length + 1];
        for (int i = 2; i <= cost.length; i++) {
            best[i] = Math.min(best[i - 1] + cost[i - 1], best[i - 2] + cost[i - 2]);
        }
        System.out.println("min cost: " + best[cost.length]);
    }
}
