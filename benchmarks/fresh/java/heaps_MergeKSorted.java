import java.util.ArrayList;
import java.util.List;
import java.util.PriorityQueue;

public class heaps_MergeKSorted {
    public static void main(String[] args) {
        int[][] lists = {{1, 5, 9}, {2, 6, 10, 14}, {3, 4, 7, 8}};
        PriorityQueue<int[]> pq = new PriorityQueue<>((x, y) -> Integer.compare(x[0], y[0]));
        for (int i = 0; i < lists.length; i++) pq.add(new int[] {lists[i][0], i, 0});
        List<Integer> out = new ArrayList<>();
        while (!pq.isEmpty()) {
            int[] t = pq.poll();
            out.add(t[0]);
            if (t[2] + 1 < lists[t[1]].length) {
                pq.add(new int[] {lists[t[1]][t[2] + 1], t[1], t[2] + 1});
            }
        }
        System.out.println(out);
    }
}
