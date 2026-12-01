function boom(): number {
  try {
    throw new Error('nope');
  } catch (e) {
    return 1;
  }
}

console.log(boom());
