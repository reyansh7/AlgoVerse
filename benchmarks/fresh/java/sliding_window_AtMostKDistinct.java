import java.util.HashMap;
import java.util.Map;

public class sliding_window_AtMostKDistinct {
    static int longest(String s, int k) {
        Map<Character, Integer> cnt = new HashMap<>();
        int left = 0, best = 0;
        for (int r = 0; r < s.length(); r++) {
            cnt.merge(s.charAt(r), 1, Integer::sum);
            while (cnt.size() > k) {
                char c = s.charAt(left++);
                if (cnt.merge(c, -1, Integer::sum) == 0) cnt.remove(c);
            }
            best = Math.max(best, r - left + 1);
        }
        return best;
    }

    public static void main(String[] args) {
        System.out.println(longest("eceba", 2));
        System.out.println(longest("aabbccdde", 3));
        System.out.println(longest("abc", 1));
    }
}
