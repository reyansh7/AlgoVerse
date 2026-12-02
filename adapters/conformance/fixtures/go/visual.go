package main

import "fmt"

func sortInPlace(xs []int) {
	for n := len(xs); n > 1; n-- {
		for i := 0; i < n-1; i++ {
			if xs[i] > xs[i+1] {
				tmp := xs[i]
				xs[i] = xs[i+1]
				xs[i+1] = tmp
			}
		}
	}
}

func main() {
	xs := []int{4, 1, 3, 2}
	sortInPlace(xs)
	fmt.Println(xs)
}
