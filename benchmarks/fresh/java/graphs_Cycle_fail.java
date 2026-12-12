import java.util.ArrayList;
import java.util.List;

public class graphs_Cycle_fail {
    static List<List<Integer>> adj = new ArrayList<>();
    static int[] color = new int[6];

    static boolean dfs(int u) {
        color[u] = 1;
        for (int v : adj.get(u)) {
            if (color[v] == 1) return true;
            if (color[v] == 0 && dfs(v)) return true;
        }
        color[u] = 2;
        return false;
    }

    public static void main(String[] args) {
        for (int i = 0; i < 6; i++) adj.add(new ArrayList<>());
        int[][] edges = {{0, 1}, {1, 2}, {2, 3}, {3, 1}, {0, 4}, {4, 5}};
        for (int[] e : edges) adj.get(e[0]).add(e[1]);
        boolean cyc = false;
        for (int i = 0; i < 6 && !cyc; i++) if (color[i] == 0) cyc = dfs(i);
        System.out.println("cycle: " + cyc);
        if (cyc) System.exit(3);
    }
}
