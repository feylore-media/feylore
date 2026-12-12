import fs from "node:fs";

const ci = fs.readFileSync(".github/workflows/ci.yml", "utf8");
const perf = fs.readFileSync(".github/workflows/performance.yml", "utf8");
const nightly = fs.readFileSync(".github/workflows/nightly.yml", "utf8");

const checks = [
  [
    "ci cancels superseded PR runs",
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}/.test(
      ci,
    ),
  ],
  [
    "ci has aggregate required job",
    /ci-required:/.test(ci) && /name:\s*CI required/.test(ci),
  ],
  ["performance has no schedule", !/^\s*schedule:/m.test(perf)],
  [
    "performance is workflow_dispatch only",
    /workflow_dispatch:/.test(perf) && !/^\s*pull_request:/m.test(perf),
  ],
  ["performance contents: read", /contents:\s*read/.test(perf)],
  [
    "nightly does not require performance",
    !/performance\.yml/.test(nightly) && !/ingest:benchmark/.test(nightly),
  ],
];

let failed = false;
for (const [name, ok] of checks) {
  console.log(`${ok ? "OK" : "FAIL"}  ${name}`);
  if (!ok) failed = true;
}
if (failed) process.exit(1);
