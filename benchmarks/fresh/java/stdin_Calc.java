import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Scanner;

public class stdin_Calc {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        Deque<Integer> stack = new ArrayDeque<>();
        while (sc.hasNext()) {
            String tok = sc.next();
            switch (tok) {
                case "+": stack.push(stack.pop() + stack.pop()); break;
                case "*": stack.push(stack.pop() * stack.pop()); break;
                case "-": {
                    int b = stack.pop(), a = stack.pop();
                    stack.push(a - b);
                    break;
                }
                default: stack.push(Integer.parseInt(tok));
            }
            System.out.println(tok + " -> " + stack);
        }
        System.out.println("result " + stack.peek());
    }
}
