import java.util.*;
/** Rotate a ring buffer until the front matches the target; not in the training suite. */
public class RingRotate {
    static int rotate(List<Integer> ring, int target) {
        int steps = 0;
        while (!ring.isEmpty() && ring.get(0) != target) {
            int x = ring.remove(0);
            ring.add(x);
            steps++;
            if (steps > ring.size() + 2) break;
        }
        return steps;
    }
    public static void main(String[] args) {
        System.out.println(rotate(new ArrayList<>(Arrays.asList(3, 1, 4, 1, 5, 9)), 5));
        System.out.println(rotate(new ArrayList<>(Arrays.asList(2, 7, 1)), 1));
    }
}
