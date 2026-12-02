using System;
class Program {
    static int boom() {
        try {
            throw new Exception("nope");
        } catch (Exception) {
            return 1;
        }
    }
    static int Main() {
        Console.WriteLine(boom());
        return 0;
    }
}
