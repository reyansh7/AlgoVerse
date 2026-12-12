import java.util.Arrays;

public class arrays_Matrix {
    static int[][] multiply(int[][] a, int[][] b) {
        int n = a.length, m = b[0].length, k = b.length;
        int[][] c = new int[n][m];
        for (int i = 0; i < n; i++)
            for (int j = 0; j < m; j++)
                for (int t = 0; t < k; t++)
                    c[i][j] += a[i][t] * b[t][j];
        return c;
    }

    public static void main(String[] args) {
        int[][] a = {{1, 2, 3}, {4, 5, 6}};
        int[][] b = {{7, 8}, {9, 10}, {11, 12}};
        int[][] c = multiply(a, b);
        for (int[] row : c) System.out.println(Arrays.toString(row));
    }
}
