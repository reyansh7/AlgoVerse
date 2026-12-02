// TypeScript source; traced via tsc source maps + the JS inspector.
function sortInPlace(xs: number[]): number[] {
  for (let n = xs.length; n > 1; n--) {
    for (let i = 0; i < n - 1; i++) {
      if (xs[i] > xs[i + 1]) {
        const tmp = xs[i];
        xs[i] = xs[i + 1];
        xs[i + 1] = tmp;
      }
    }
  }
  return xs;
}

console.log(JSON.stringify(sortInPlace([4, 1, 3, 2])));
