import java.util.*;
/** Reachability over a HashMap adjacency — unfamiliar to the held-out corpus. */
public class MapReach {
    static boolean reach(Map<Integer, List<Integer>> adj, int start, int goal) {
        Set<Integer> seen = new HashSet<>();
        seen.add(start);
        ArrayDeque<Integer> q = new ArrayDeque<>();
        q.add(start);
        while (!q.isEmpty()) {
            int u = q.removeFirst();
            if (u == goal) return true;
            for (int v : adj.getOrDefault(u, List.of())) {
                if (seen.add(v)) q.add(v);
            }
        }
        return false;
    }
    public static void main(String[] args) {
        Map<Integer, List<Integer>> adj = new HashMap<>();
        adj.put(0, Arrays.asList(1, 2));
        adj.put(1, Arrays.asList(3));
        adj.put(2, Arrays.asList(3));
        adj.put(3, List.of());
        System.out.println(reach(adj, 0, 3) ? 1 : 0);
        System.out.println(reach(adj, 3, 0) ? 1 : 0);
    }
}
