function go(): number[] {
  const xs: number[] = [1, 2];
  xs.push(3);
  xs[0] = 9;
  return xs;
}

console.log(go());
