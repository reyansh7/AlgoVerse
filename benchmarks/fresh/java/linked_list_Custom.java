public class linked_list_Custom {
    static class Node {
        int val;
        Node next;

        Node(int v) {
            val = v;
        }
    }

    static class MyList {
        Node head;
        int size;

        void addFirst(int v) {
            Node n = new Node(v);
            n.next = head;
            head = n;
            size++;
        }

        void addLast(int v) {
            Node n = new Node(v);
            size++;
            if (head == null) {
                head = n;
                return;
            }
            Node p = head;
            while (p.next != null) p = p.next;
            p.next = n;
        }

        boolean remove(int v) {
            if (head == null) return false;
            if (head.val == v) {
                head = head.next;
                size--;
                return true;
            }
            for (Node p = head; p.next != null; p = p.next) {
                if (p.next.val == v) {
                    p.next = p.next.next;
                    size--;
                    return true;
                }
            }
            return false;
        }

        public String toString() {
            StringBuilder sb = new StringBuilder("[");
            for (Node p = head; p != null; p = p.next) {
                sb.append(p.val);
                if (p.next != null) sb.append(", ");
            }
            return sb.append("]").toString();
        }
    }

    public static void main(String[] args) {
        MyList l = new MyList();
        for (int i = 1; i <= 4; i++) l.addLast(i * 3);
        l.addFirst(0);
        System.out.println(l + " size " + l.size);
        System.out.println(l.remove(6) + " " + l.remove(100));
        System.out.println(l + " size " + l.size);
    }
}
