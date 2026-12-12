#include <iostream>

struct Vec2 {
    double x, y;
    Vec2(double a = 0, double b = 0) : x(a), y(b) {}
    Vec2 operator+(const Vec2& o) const { return Vec2(x + o.x, y + o.y); }
    Vec2 operator*(double k) const { return Vec2(x * k, y * k); }
    double dot(const Vec2& o) const { return x * o.x + y * o.y; }
};

class Particle {
    Vec2 pos, vel;

public:
    Particle(Vec2 p, Vec2 v) : pos(p), vel(v) {}
    void step(double dt) { pos = pos + vel * dt; }
    void report() const { std::cout << "(" << pos.x << ", " << pos.y << ")\n"; }
};

int main() {
    Particle p(Vec2(0, 0), Vec2(2, 1));
    for (int i = 0; i < 5; i++) {
        p.step(0.5);
        p.report();
    }
    std::cout << Vec2(1, 2).dot(Vec2(3, 4)) << "\n";
}
