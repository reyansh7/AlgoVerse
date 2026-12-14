import java.util.LinkedHashMap;
import java.util.Map;

public class hashmap_LruCache {
    static class Lru<K, V> extends LinkedHashMap<K, V> {
        private final int cap;

        Lru(int cap) {
            super(16, 0.75f, true);
            this.cap = cap;
        }

        @Override
        protected boolean removeEldestEntry(Map.Entry<K, V> e) {
            return size() > cap;
        }
    }

    public static void main(String[] args) {
        Lru<String, Integer> c = new Lru<>(3);
        c.put("a", 1);
        c.put("b", 2);
        c.put("c", 3);
        c.get("a");
        c.put("d", 4);
        System.out.println(c.keySet());
        c.put("e", 5);
        System.out.println(c.keySet() + " has b? " + c.containsKey("b"));
    }
}
