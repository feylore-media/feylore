import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const root = path.dirname(
  createRequire(import.meta.url).resolve("epubcheck-standalone/package.json"),
);
const pkg = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
);
if (
  pkg.version !== "5.3.0-build3" ||
  !["LICENSE", "THIRD-PARTY-NOTICES.txt", "dist/epubcheck-engine.js"].every(
    (file) => fs.existsSync(path.join(root, file)),
  )
)
  throw new Error("Standalone validator or required notices unavailable");
const { Epub } = await import("@storyteller/epub");
if (typeof Epub.upgrade !== "function")
  throw new Error("Storyteller upgrade unavailable");
console.log(
  `epubcheck-standalone ${pkg.version}, engine and license notices available`,
);
console.log("Storyteller 1.1.1 upgrade available");
