public class backtracking_Sudoku4 {
    static int[][] g = {
        {1, 0, 0, 0},
        {0, 0, 3, 0},
        {0, 4, 0, 0},
        {0, 0, 0, 2}
    };

    static boolean ok(int r, int c, int v) {
        for (int i = 0; i < 4; i++) {
            if (g[r][i] == v || g[i][c] == v) return false;
        }
        int br = r / 2 * 2, bc = c / 2 * 2;
        for (int i = 0; i < 2; i++)
            for (int j = 0; j < 2; j++)
                if (g[br + i][bc + j] == v) return false;
        return true;
    }

    static boolean solve(int pos) {
        if (pos == 16) return true;
        int r = pos / 4, c = pos % 4;
        if (g[r][c] != 0) return solve(pos + 1);
        for (int v = 1; v <= 4; v++) {
            if (ok(r, c, v)) {
                g[r][c] = v;
                if (solve(pos + 1)) return true;
                g[r][c] = 0;
            }
        }
        return false;
    }

    public static void main(String[] args) {
        boolean r = solve(0);
        System.out.println("solved: " + r);
        for (int[] row : g) {
            StringBuilder sb = new StringBuilder();
            for (int x : row) sb.append(x).append(' ');
            System.out.println(sb.toString().trim());
        }
    }
}
