import { readFile } from "node:fs/promises";

const report = JSON.parse(await readFile(process.argv[2], "utf8"));
if (report.numPendingTests) {
  throw new Error(`${report.numPendingTests} selected tests were skipped`);
}
console.log(`${report.numPassedTests} passed, 0 skipped`);
