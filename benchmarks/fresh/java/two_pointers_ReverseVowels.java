public class two_pointers_ReverseVowels {
    static boolean vowel(char c) {
        return "aeiouAEIOU".indexOf(c) >= 0;
    }

    static String reverseVowels(String s) {
        char[] ch = s.toCharArray();
        int i = 0, j = ch.length - 1;
        while (i < j) {
            while (i < j && !vowel(ch[i])) i++;
            while (i < j && !vowel(ch[j])) j--;
            char t = ch[i];
            ch[i] = ch[j];
            ch[j] = t;
            i++;
            j--;
        }
        return new String(ch);
    }

    public static void main(String[] args) {
        System.out.println(reverseVowels("education"));
        System.out.println(reverseVowels("Leetcode"));
    }
}
