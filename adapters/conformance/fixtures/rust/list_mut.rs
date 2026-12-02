fn apply() {
    let mut xs = vec![1, 2];
    xs.push(3);
    xs[0] = 9;
    println!("{:?}", xs);
}

fn main() {
    apply();
}
