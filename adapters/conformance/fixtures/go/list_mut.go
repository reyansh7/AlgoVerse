package main

import "fmt"

func apply() {
	xs := []int{1, 2}
	xs = append(xs, 3)
	xs[0] = 9
	fmt.Println(xs)
}

func main() {
	apply()
}
