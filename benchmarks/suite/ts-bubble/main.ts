const data = require("fs").readFileSync(0, "utf8").trim().split(/\s+/).map(Number);
const count = data[0];
const values = data.slice(1, 1 + count);
for (let pass = 0; pass < count; pass += 1) {
  for (let index = 0; index < count - 1; index += 1) {
    if (values[index] > values[index + 1]) {
      const held = values[index];
      values[index] = values[index + 1];
      values[index + 1] = held;
    }
  }
}
console.log(values.join(" "));
