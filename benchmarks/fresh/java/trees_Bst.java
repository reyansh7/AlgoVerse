public class trees_Bst {
    static class Node {
        int key;
        Node left, right;

        Node(int k) {
            key = k;
        }
    }

    static Node insert(Node n, int k) {
        if (n == null) return new Node(k);
        if (k < n.key) n.left = insert(n.left, k);
        else if (k > n.key) n.right = insert(n.right, k);
        return n;
    }

    static int min(Node n) {
        while (n.left != null) n = n.left;
        return n.key;
    }

    static Node delete(Node n, int k) {
        if (n == null) return null;
        if (k < n.key) n.left = delete(n.left, k);
        else if (k > n.key) n.right = delete(n.right, k);
        else {
            if (n.left == null) return n.right;
            if (n.right == null) return n.left;
            n.key = min(n.right);
            n.right = delete(n.right, n.key);
        }
        return n;
    }

    static void inorder(Node n, StringBuilder sb) {
        if (n == null) return;
        inorder(n.left, sb);
        sb.append(n.key).append(' ');
        inorder(n.right, sb);
    }

    public static void main(String[] args) {
        Node root = null;
        for (int k : new int[] {40, 20, 60, 10, 30, 50, 70, 25, 35}) root = insert(root, k);
        StringBuilder sb = new StringBuilder();
        inorder(root, sb);
        System.out.println(sb);
        root = delete(root, 20);
        root = delete(root, 40);
        sb = new StringBuilder();
        inorder(root, sb);
        System.out.println(sb + "| root=" + root.key);
    }
}
