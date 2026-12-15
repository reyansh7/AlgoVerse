import java.util.HashMap;
import java.util.Map;
public class Freq {
  static int freq(int[] xs) {
    Map<Integer, Integer> counts = new HashMap<>();
    for (int x : xs) counts.put(x, counts.getOrDefault(x, 0) + 1);
    return counts.getOrDefault(2, 0);
  }
  public static void main(String[] args) { System.out.println(freq(new int[]{1, 2, 2, 3, 2, 4})); }
}
