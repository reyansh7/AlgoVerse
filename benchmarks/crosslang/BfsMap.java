import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Queue;

public class BfsMap {
  static int bfs(Map<Integer, List<Integer>> adj, int start) {
    Map<Integer, Boolean> seen = new HashMap<>();
    Queue<Integer> q = new ArrayDeque<>();
    seen.put(start, true);
    q.add(start);
    int order = 0;
    while (!q.isEmpty()) {
      int u = q.remove();
      order++;
      List<Integer> nbrs = adj.get(u);
      if (nbrs == null) continue;
      for (int v : nbrs) {
        if (!Boolean.TRUE.equals(seen.get(v))) {
          seen.put(v, true);
          q.add(v);
        }
      }
    }
    return order;
  }

  public static void main(String[] args) {
    Map<Integer, List<Integer>> adj = new HashMap<>();
    adj.put(0, list(1, 2));
    adj.put(1, list(0, 3));
    adj.put(2, list(0));
    adj.put(3, list(1));
    System.out.println(bfs(adj, 0));
  }

  static List<Integer> list(int... xs) {
    List<Integer> out = new ArrayList<>();
    for (int x : xs) out.add(x);
    return out;
  }
}
