public class classes_Shapes {
    interface Shape {
        double area();

        String name();
    }

    static class Rect implements Shape {
        final double w, h;

        Rect(double w, double h) {
            this.w = w;
            this.h = h;
        }

        public double area() {
            return w * h;
        }

        public String name() {
            return "rect";
        }
    }

    static class Circle implements Shape {
        final double r;

        Circle(double r) {
            this.r = r;
        }

        public double area() {
            return Math.PI * r * r;
        }

        public String name() {
            return "circle";
        }
    }

    public static void main(String[] args) {
        Shape[] shapes = {new Rect(3, 4), new Circle(2), new Rect(1.5, 2)};
        double total = 0;
        for (Shape s : shapes) {
            System.out.printf("%s %.2f%n", s.name(), s.area());
            total += s.area();
        }
        System.out.printf("total %.2f%n", total);
    }
}
