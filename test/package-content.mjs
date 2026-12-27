// The files the package must hold, read from the list npm would pack: every
// file the entry points of package.json name, and the files that only the
// build writes.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const packed = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8", maxBuffer: 1 << 26 }));
const files = new Map(packed[0].files.map((f) => [f.path, f.size]));

const needed = new Set();
const entries = (value) => {
    if (typeof value === "string") needed.add(value.replace(/^\.\//, ""));
    else if (value && typeof value === "object") Object.values(value).forEach(entries);
};
[pkg.main, pkg.module, pkg.types, pkg.browser, pkg.bin, pkg.exports].forEach(entries);
for (const name of ["index.js", "index.css", "index.d.ts"]) needed.add(`assets/standalone/faust-ui/${name}`);
for (const name of ["index.js", "index.d.ts"]) needed.add(`assets/standalone/faustwasm/${name}`);
for (const name of ["libfaust-wasm.js", "libfaust-wasm.mjs", "libfaust-wasm.wasm", "libfaust-wasm.data"]) needed.add(`libfaust-wasm/${name}`);

const missing = [...needed].filter((f) => (f.includes("*") ? ![...files.keys()].some((p) => p.startsWith(f.split("*")[0])) : !files.get(f)));
console.log(`${files.size} files, ${needed.size} needed, ${missing.length} missing`);
if (missing.length) {
    console.error(missing.join("\n"));
    process.exit(1);
}
