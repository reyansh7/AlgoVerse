use std::io::{self, Read};

fn main() {
    let mut raw = String::new();
    io::stdin().read_to_string(&mut raw).unwrap();
    let data: Vec<i32> = raw.split_whitespace().map(|s| s.parse().unwrap()).collect();
    let n = data[0] as usize;
    let mut a = data[1..1 + n].to_vec();
    for i in 0..n {
        for j in 0..n - 1 - i {
            if a[j] > a[j + 1] {
                a.swap(j, j + 1);
            }
        }
    }
    for (i, v) in a.iter().enumerate() {
        if i > 0 {
            print!(" ");
        }
        print!("{v}");
    }
    println!();
}
