import java.util.Collections;
import java.util.PriorityQueue;

public class heaps_PriorityQueue {
    public static void main(String[] args) {
        PriorityQueue<Integer> minHeap = new PriorityQueue<>();
        PriorityQueue<Integer> maxHeap = new PriorityQueue<>(Collections.reverseOrder());
        int[] stream = {5, 15, 1, 3, 8, 20, 2};
        for (int x : stream) {
            minHeap.add(x);
            maxHeap.add(x);
            System.out.println("added " + x + " min=" + minHeap.peek() + " max=" + maxHeap.peek());
        }
        StringBuilder sb = new StringBuilder();
        while (minHeap.size() > 3) sb.append(minHeap.poll()).append(' ');
        System.out.println(sb.toString().trim());
    }
}
