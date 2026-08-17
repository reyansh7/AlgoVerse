import dev.algoverse.AvList;
import dev.algoverse.Trace;

import java.nio.file.Path;
import java.util.List;

/** Educational bubble sort → Trace JSON. */
public class BubbleSort {
  public static void main(String[] args) throws Exception {
    Trace tr = new Trace("bubble_sort");
    AvList a = new AvList(tr, List.of(5, 4, 3, 2));
    tr.call("bubble_sort", "Begin");
    int n = a.size();
    for (int i = 0; i < n - 1; i++) {
      for (int j = 0; j < n - i - 1; j++) {
        a.compareAt(j, j + 1);
        if (a.get(j) > a.get(j + 1)) a.swapAt(j, j + 1);
      }
    }
    tr.return_("bubble_sort");
    tr.save(Path.of("bubble_java.trace.json"));
    System.out.println("wrote bubble_java.trace.json");
  }
}
