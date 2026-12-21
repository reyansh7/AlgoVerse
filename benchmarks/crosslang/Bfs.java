import java.util.ArrayList;
import java.util.List;

public class Bfs {
  static int bfs(int[][] adj, int start) {
    boolean[] seen = new boolean[adj.length];
    List<Integer> q = new ArrayList<>();
    seen[start] = true;
    q.add(start);
    int order = 0;
    while (!q.isEmpty()) {
      int u = q.remove(0);
      order++;
      for (int v : adj[u]) {
        if (!seen[v]) {
          seen[v] = true;
          q.add(v);
        }
      }
    }
    return order;
  }

  public static void main(String[] args) {
    int[][] adj = {{1, 2}, {0, 3}, {0}, {1}};
    System.out.println(bfs(adj, 0));
  }
}
