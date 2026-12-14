public class classes_Counter_fail {
    static class Counter {
        private int value;
        private final int limit;

        Counter(int limit) {
            this.limit = limit;
        }

        boolean increment() {
            if (value >= limit) return false;
            value++;
            return true;
        }

        int get() {
            return value;
        }
    }

    public static void main(String[] args) {
        Counter c = new Counter(5);
        int refused = 0;
        for (int i = 0; i < 8; i++) {
            if (!c.increment()) refused++;
        }
        System.out.println("value=" + c.get() + " refused=" + refused);
        if (refused > 0) System.exit(3);
        System.out.println("not reached");
    }
}
