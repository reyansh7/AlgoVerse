package main

import "fmt"

func boom() (n int) {
	defer func() {
		if recover() != nil {
			n = 1
		}
	}()
	panic("nope")
}

func main() {
	fmt.Println(boom())
}
