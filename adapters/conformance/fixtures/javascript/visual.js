// Real JS execution for a Studio animation still: swap adjacent
// items in an array until they are sorted. Not a catalogue entry;
// the engine only sees observed obj.mut events.
function sortInPlace(xs) {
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
