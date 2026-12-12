public class strings_Vowels {
    static String compress(String s) {
        StringBuilder sb = new StringBuilder();
        int i = 0;
        while (i < s.length()) {
            int j = i;
            while (j < s.length() && s.charAt(j) == s.charAt(i)) j++;
            sb.append(s.charAt(i));
            if (j - i > 1) sb.append(j - i);
            i = j;
        }
        return sb.toString();
    }

    public static void main(String[] args) {
        String s = "Programming Is Fun";
        int v = 0, up = 0;
        for (char c : s.toCharArray()) {
            if ("aeiouAEIOU".indexOf(c) >= 0) v++;
            if (Character.isUpperCase(c)) up++;
        }
        System.out.println("vowels=" + v + " upper=" + up);
        System.out.println(compress("aaabbbbcdd"));
        System.out.println(s.toLowerCase().replace(' ', '_'));
    }
}
