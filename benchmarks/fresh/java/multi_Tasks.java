import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashSet;
import java.util.PriorityQueue;
import java.util.Set;

public class multi_Tasks {
    record Task(String id, int priority) {}

    public static void main(String[] args) {
        PriorityQueue<Task> pq = new PriorityQueue<>((a, b) -> b.priority() - a.priority());
        pq.add(new Task("t1", 3));
        pq.add(new Task("t2", 9));
        pq.add(new Task("t3", 5));
        pq.add(new Task("t2", 4));
        pq.add(new Task("t4", 7));
        Set<String> done = new HashSet<>();
        Deque<String> history = new ArrayDeque<>();
        while (!pq.isEmpty()) {
            Task t = pq.poll();
            if (!done.add(t.id())) {
                System.out.println("skip duplicate " + t.id());
                continue;
            }
            history.push(t.id());
            System.out.println("run " + t.id() + " p" + t.priority());
        }
        System.out.println("latest first: " + history);
    }
}
