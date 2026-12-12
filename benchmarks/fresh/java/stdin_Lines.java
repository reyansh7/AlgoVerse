import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;

public class stdin_Lines {
    public static void main(String[] args) throws IOException {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String line;
        int lineNo = 0, longest = 0;
        String longestLine = "";
        while ((line = br.readLine()) != null) {
            lineNo++;
            String t = line.trim();
            System.out.println(lineNo + ": " + t.toUpperCase() + " (" + t.length() + ")");
            if (t.length() > longest) {
                longest = t.length();
                longestLine = t;
            }
        }
        System.out.println("longest: " + longestLine);
    }
}
