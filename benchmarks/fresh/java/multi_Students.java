import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public class multi_Students {
    static class Student {
        String name;
        int grade;
        List<Integer> scores = new ArrayList<>();

        Student(String n, int g) {
            name = n;
            grade = g;
        }

        double avg() {
            int s = 0;
            for (int x : scores) s += x;
            return scores.isEmpty() ? 0 : s / (double) scores.size();
        }
    }

    public static void main(String[] args) {
        String[] names = {"ava", "ben", "cho", "dev", "eli"};
        int[] grades = {9, 10, 9, 11, 10};
        Map<String, Student> byName = new HashMap<>();
        Map<Integer, List<String>> byGrade = new TreeMap<>();
        for (int i = 0; i < names.length; i++) {
            Student s = new Student(names[i], grades[i]);
            for (int k = 0; k < 3; k++) s.scores.add(60 + (i * 7 + k * 11) % 40);
            byName.put(names[i], s);
            byGrade.computeIfAbsent(grades[i], g -> new ArrayList<>()).add(names[i]);
        }
        System.out.println(byGrade);
        for (String n : names) System.out.printf("%s %.1f%n", n, byName.get(n).avg());
    }
}
