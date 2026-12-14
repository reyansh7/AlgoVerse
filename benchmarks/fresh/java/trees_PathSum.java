import java.util.ArrayList;
import java.util.List;

public class trees_PathSum {
    record N(int v, N l, N r) {}

    static void paths(N n, int remain, List<Integer> cur, List<List<Integer>> out) {
        if (n == null) return;
        cur.add(n.v());
        if (n.l() == null && n.r() == null && remain == n.v()) out.add(new ArrayList<>(cur));
        paths(n.l(), remain - n.v(), cur, out);
        paths(n.r(), remain - n.v(), cur, out);
        cur.remove(cur.size() - 1);
    }

    public static void main(String[] args) {
        N tree = new N(5,
            new N(4, new N(11, new N(7, null, null), new N(2, null, null)), null),
            new N(8, new N(13, null, null), new N(4, new N(5, null, null), new N(1, null, null))));
        List<List<Integer>> out = new ArrayList<>();
        paths(tree, 22, new ArrayList<>(), out);
        System.out.println(out);
    }
}
