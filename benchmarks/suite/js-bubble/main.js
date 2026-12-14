const fs = require("fs");
const data = fs.readFileSync(0, "utf8").trim().split(/\s+/).map(Number);
const n = data[0];
const a = data.slice(1, 1 + n);
for (let i = 0; i < n; i++) {
  for (let j = 0; j + 1 < n - i; j++) {
    if (a[j] > a[j + 1]) {
      const t = a[j];
      a[j] = a[j + 1];
      a[j + 1] = t;
    }
  }
}
console.log(a.join(" "));
