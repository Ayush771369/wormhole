import fs from "node:fs";
import path from "node:path";

const src = path.resolve("src/receiver");
const dest = path.resolve("dist/receiver");
fs.mkdirSync(dest, { recursive: true });

for (const name of ["index.html", "style.css", "app.js"]) {
  fs.copyFileSync(path.join(src, name), path.join(dest, name));
}
console.log("Copied receiver assets to dist/receiver");
