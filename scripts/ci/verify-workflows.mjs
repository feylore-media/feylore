import fs from "node:fs";
import path from "node:path";

const workflowsDir = ".github/workflows";
const ci = fs.readFileSync(path.join(workflowsDir, "ci.yml"), "utf8");
const perf = fs.readFileSync(
  path.join(workflowsDir, "performance.yml"),
  "utf8",
);
const nightly = fs.readFileSync(path.join(workflowsDir, "nightly.yml"), "utf8");
const workflowFiles = fs
  .readdirSync(workflowsDir)
  .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
  .map((f) => path.join(workflowsDir, f));

// Verify every local script and composite action referenced in workflows exists.
const missingRefs = [];
const scriptRefPattern =
  /\b(?:node|python3?|tsx|bash|sh)\s+(?:-[^\s]+\s+)*(scripts\/[A-Za-z0-9._/-]+\.(?:mjs|cjs|js|ts|py|sh))/g;
const actionRefPattern = /uses:\s*(\.\/\.github\/actions\/[A-Za-z0-9._/-]+)/g;

for (const wfPath of workflowFiles) {
  const content = fs.readFileSync(wfPath, "utf8");
  for (const match of content.matchAll(scriptRefPattern)) {
    const scriptPath = match[1];
    if (!fs.existsSync(scriptPath)) {
      missingRefs.push(`${wfPath} -> missing script ${scriptPath}`);
    }
  }
  for (const match of content.matchAll(actionRefPattern)) {
    const actionDir = match[1].replace(/^\.\//, "");
    const actionYml = path.join(actionDir, "action.yml");
    const actionYaml = path.join(actionDir, "action.yaml");
    if (!fs.existsSync(actionYml) && !fs.existsSync(actionYaml)) {
      missingRefs.push(`${wfPath} -> missing composite action ${actionDir}`);
    }
  }
}

// Verify every write-test-summary.mjs call in ci.yml is guarded for pre-checkout failures.
const summaryCallLines = ci
  .split(/\r?\n/)
  .filter((line) => line.includes("node scripts/write-test-summary.mjs"));
const summaryGuardCount = (
  ci.match(/\[ -f scripts\/write-test-summary\.mjs \]/g) ?? []
).length;

const coderabbitPath = ".coderabbit.yaml";
const coderabbitExists = fs.existsSync(coderabbitPath);
const coderabbitContent = coderabbitExists
  ? fs.readFileSync(coderabbitPath, "utf8")
  : "";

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
  ["ci does not pull postgres Docker images", !/image:\s*postgres:/i.test(ci)],
  [
    "nightly does not pull postgres Docker images",
    !/image:\s*postgres:/i.test(nightly),
  ],
  [
    "performance does not pull postgres Docker images",
    !/image:\s*postgres:/i.test(perf),
  ],
  [
    "all workflow script and local action references exist",
    missingRefs.length === 0,
  ],
  [
    "ci guards write-test-summary calls against pre-checkout failures",
    summaryCallLines.length > 0 && summaryGuardCount >= summaryCallLines.length,
  ],
  [
    "coderabbit auto_apply_labels enabled",
    coderabbitExists && /auto_apply_labels:\s*true/.test(coderabbitContent),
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
if (missingRefs.length > 0) {
  for (const ref of missingRefs) {
    console.error(`MISSING  ${ref}`);
  }
}
if (failed) process.exit(1);
