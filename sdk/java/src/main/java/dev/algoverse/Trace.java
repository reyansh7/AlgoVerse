package dev.algoverse;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * AlgoVerse Java educational Trace emitter — same Trace IR as Python/C++.
 * Pair with {@link AvList} / {@link AvStack} wrappers (not full JVM arbitrary tracing).
 */
public final class Trace {
  private final String algorithm;
  private final String language;
  private String version = "0.1";
  private final List<Integer> initialArray = new ArrayList<>();
  private final List<Integer> initialStack = new ArrayList<>();
  private final List<String> events = new ArrayList<>();
  private int t = 0;

  public Trace(String algorithm) {
    this(algorithm, "java");
  }

  public Trace(String algorithm, String language) {
    this.algorithm = algorithm;
    this.language = language;
  }

  public void setArrayInitial(List<Integer> arr) {
    initialArray.clear();
    initialArray.addAll(arr);
    version = "0.1";
  }

  public void setStackInitial(List<Integer> st) {
    initialStack.clear();
    initialStack.addAll(st);
    version = "0.2";
  }

  public void call(String frame, String phase) {
    String data = "{\"frame\":\"" + esc(frame) + "\"";
    if (phase != null && !phase.isEmpty()) data += ",\"phase\":\"" + esc(phase) + "\"";
    data += "}";
    push("call", data, null);
  }

  public void return_(String frame) {
    push("return", "{\"frame\":\"" + esc(frame) + "\"}", null);
  }

  public void compare(int i, int j) {
    push("compare", "{\"i\":" + i + ",\"j\":" + j + "}", null);
  }

  public void swap(int i, int j) {
    push("swap", "{\"i\":" + i + ",\"j\":" + j + "}", null);
  }

  public void write(int i, int value) {
    push("write", "{\"i\":" + i + ",\"value\":" + value + "}", null);
  }

  public void structReplace(String name, List<Integer> values, String desc) {
    version = "0.2";
    StringBuilder sb = new StringBuilder("{\"name\":\"").append(esc(name)).append("\",\"value\":[");
    for (int i = 0; i < values.size(); i++) {
      if (i > 0) sb.append(',');
      sb.append(values.get(i));
    }
    sb.append("]}");
    push("struct", sb.toString(), desc);
  }

  public String toJson() {
    StringBuilder o = new StringBuilder();
    o.append("{\n  \"version\": \"").append(version).append("\",\n");
    o.append("  \"language\": \"").append(esc(language)).append("\",\n");
    o.append("  \"algorithm\": \"").append(esc(algorithm)).append("\",\n");
    o.append("  \"metadata\": {\n    \"initial\": {\n");
    o.append("      \"array\": ").append(ints(initialArray));
    if (!initialStack.isEmpty()) {
      o.append(",\n      \"stack\": ").append(ints(initialStack));
    }
    o.append("\n    }\n  },\n  \"events\": [\n");
    for (int i = 0; i < events.size(); i++) {
      if (i > 0) o.append(",\n");
      o.append(events.get(i));
    }
    o.append("\n  ]\n}\n");
    return o.toString();
  }

  public void save(Path path) throws IOException {
    Files.writeString(path, toJson());
  }

  private void push(String type, String data, String desc) {
    t++;
    StringBuilder e = new StringBuilder();
    e.append("    {\"type\":\"").append(type).append("\",\"timestamp\":").append(t);
    e.append(",\"data\":").append(data);
    if (desc != null && !desc.isEmpty()) {
      e.append(",\"description\":\"").append(esc(desc)).append("\"");
    }
    e.append("}");
    events.add(e.toString());
  }

  private static String ints(List<Integer> xs) {
    StringBuilder sb = new StringBuilder("[");
    for (int i = 0; i < xs.size(); i++) {
      if (i > 0) sb.append(", ");
      sb.append(xs.get(i));
    }
    return sb.append("]").toString();
  }

  private static String esc(String s) {
    return s.replace("\\", "\\\\").replace("\"", "\\\"");
  }
}
