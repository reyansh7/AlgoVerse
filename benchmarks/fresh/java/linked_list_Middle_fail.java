public class linked_list_Middle_fail {
    static class ListNode {
        int v;
        ListNode next;

        ListNode(int v, ListNode next) {
            this.v = v;
            this.next = next;
        }
    }

    static ListNode middle(ListNode head) {
        ListNode slow = head, fast = head;
        while (fast != null && fast.next != null) {
            slow = slow.next;
            fast = fast.next.next;
        }
        return slow;
    }

    static ListNode build(int... xs) {
        ListNode h = null;
        for (int i = xs.length - 1; i >= 0; i--) h = new ListNode(xs[i], h);
        return h;
    }

    public static void main(String[] args) {
        System.out.println("middle of 5: " + middle(build(1, 2, 3, 4, 5)).v);
        System.out.println("middle of 6: " + middle(build(1, 2, 3, 4, 5, 6)).v);
        ListNode empty = build();
        ListNode m = middle(empty);
        if (m == null) throw new IllegalStateException("empty list has no middle");
        System.out.println(m.v);
    }
}
