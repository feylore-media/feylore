#!/usr/bin/env node
import { selectRoutineChecks } from "../../src/shared/ci-select-checks.js";

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

async function main() {
  const args = process.argv.slice(2);
  let files: string[] = [];
  if (args.includes("--stdin")) {
    const text = await readStdin();
    files = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } else {
    const idx = args.indexOf("--files");
    files = idx >= 0 ? args.slice(idx + 1) : args;
  }
  const selection = selectRoutineChecks(files);
  process.stdout.write(JSON.stringify(selection, null, 2) + "\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
