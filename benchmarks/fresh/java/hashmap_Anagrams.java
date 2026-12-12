import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class hashmap_Anagrams {
    public static void main(String[] args) {
        String[] words = {"listen", "silent", "enlist", "google", "gogole", "cat", "act", "dog"};
        Map<String, List<String>> groups = new HashMap<>();
        for (String w : words) {
            char[] c = w.toCharArray();
            Arrays.sort(c);
            groups.computeIfAbsent(new String(c), k -> new ArrayList<>()).add(w);
        }
        List<String> keys = new ArrayList<>(groups.keySet());
        keys.sort(null);
        for (String k : keys) System.out.println(k + " -> " + groups.get(k));
    }
}
