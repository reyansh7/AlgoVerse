using System;
using System.Collections.Generic;
class Program {
    static void apply() {
        var xs = new List<int> { 1, 2 };
        xs.Add(3);
        xs[0] = 9;
        Console.WriteLine("[" + string.Join(", ", xs) + "]");
    }
    static void Main() {
        apply();
    }
}
