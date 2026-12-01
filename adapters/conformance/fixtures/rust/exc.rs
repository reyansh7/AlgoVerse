fn boom() -> i32 {
    let _ = std::panic::catch_unwind(|| {
        panic!("nope");
    });
    1
}

fn main() {
    println!("{}", boom());
}
