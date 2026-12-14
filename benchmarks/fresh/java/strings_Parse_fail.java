public class strings_Parse_fail {
    static int parseDigits(String s) {
        int n = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') {
                throw new IllegalStateException("bad digit '" + c + "' at " + i);
            }
            n = n * 10 + (c - '0');
        }
        return n;
    }

    public static void main(String[] args) {
        String[] inputs = {"123", "4096", "77x1"};
        int total = 0;
        for (String in : inputs) {
            System.out.println("parsing " + in);
            total += parseDigits(in);
            System.out.println("total " + total);
        }
    }
}
