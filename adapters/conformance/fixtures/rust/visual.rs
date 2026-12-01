fn sort_in_place(xs: &mut [i32]) {
    let mut n = xs.len();
    while n > 1 {
        let mut i = 0;
        while i < n - 1 {
            if xs[i] > xs[i + 1] {
                let tmp = xs[i];
                xs[i] = xs[i + 1];
                xs[i + 1] = tmp;
            }
            i += 1;
        }
        n -= 1;
    }
}

fn main() {
    let mut xs = vec![4, 1, 3, 2];
    sort_in_place(&mut xs);
    println!("{:?}", xs);
}
