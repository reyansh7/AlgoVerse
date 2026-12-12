import java.util.ArrayList;
import java.util.List;

public class backtracking_Parentheses {
    static void gen(List<String> out, StringBuilder sb, int open, int close, int n) {
        if (sb.length() == 2 * n) {
            out.add(sb.toString());
            return;
        }
        if (open < n) {
            sb.append('(');
            gen(out, sb, open + 1, close, n);
            sb.deleteCharAt(sb.length() - 1);
        }
        if (close < open) {
            sb.append(')');
            gen(out, sb, open, close + 1, n);
            sb.deleteCharAt(sb.length() - 1);
        }
    }

    public static void main(String[] args) {
        List<String> res = new ArrayList<>();
        gen(res, new StringBuilder(), 0, 0, 3);
        System.out.println(res.size() + " " + res);
    }
}
