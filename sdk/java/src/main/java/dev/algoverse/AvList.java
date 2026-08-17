package dev.algoverse;

import java.util.ArrayList;
import java.util.List;

/** Educational array list emitting compare/swap into a Trace. */
public final class AvList {
  private final Trace tr;
  private final List<Integer> data;

  public AvList(Trace tr, List<Integer> initial) {
    this.tr = tr;
    this.data = new ArrayList<>(initial);
    tr.setArrayInitial(this.data);
  }

  public int get(int i) {
    return data.get(i);
  }

  public void set(int i, int value) {
    data.set(i, value);
    tr.write(i, value);
  }

  public int size() {
    return data.size();
  }

  public void compareAt(int i, int j) {
    tr.compare(i, j);
  }

  public void swapAt(int i, int j) {
    int tmp = data.get(i);
    data.set(i, data.get(j));
    data.set(j, tmp);
    tr.swap(i, j);
  }

  public List<Integer> snapshot() {
    return new ArrayList<>(data);
  }
}
