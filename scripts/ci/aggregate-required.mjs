/**
 * Stable aggregate required CI check.
 * Always exits 0 only when every applicable routine job succeeded
 * (or was correctly skipped as inapplicable). Optional jobs are ignored.
 */
const selectResult = process.env.RESULT_SELECT || "unknown";
let selection;
try {
  selection = JSON.parse(process.env.SELECTION_JSON || '{"jobs":[]}');
} catch {
  selection = {
    jobs: [],
    changeClass: "invalid",
    reasons: ["invalid selection json"],
  };
}
const applicable = new Set(selection.jobs || []);

const results = {
  quality: process.env.RESULT_QUALITY || "unknown",
  sql: process.env.RESULT_SQL || "unknown",
  frontend: process.env.RESULT_FRONTEND || "unknown",
  "backend-unit": process.env.RESULT_BACKEND_UNIT || "unknown",
  "db-migrations": process.env.RESULT_DB_MIGRATIONS || "unknown",
  "integration-core": process.env.RESULT_INTEGRATION_CORE || "unknown",
  "integration-media": process.env.RESULT_INTEGRATION_MEDIA || "unknown",
  "integration-user": process.env.RESULT_INTEGRATION_USER || "unknown",
  "integration-ingestion-core":
    process.env.RESULT_INTEGRATION_INGESTION_CORE || "unknown",
  "integration-ingestion-media":
    process.env.RESULT_INTEGRATION_INGESTION_MEDIA || "unknown",
  "integration-recovery": process.env.RESULT_INTEGRATION_RECOVERY || "unknown",
  docker: process.env.RESULT_DOCKER || "unknown",
};

const lines = [
  "### Required CI aggregate",
  "",
  `| Job | Applicable | Result |`,
  `| --- | --- | --- |`,
];
let failed = false;

if (selectResult !== "success") {
  failed = true;
  lines.push(`| select | yes | ${selectResult} |`);
}
if (!applicable.size && selectResult === "success") {
  failed = true;
  lines.push("| (none) | yes | empty selection |");
}

for (const job of applicable) {
  if (!(job in results)) {
    failed = true;
    lines.push(`| ${job} | yes | unmapped job key |`);
  }
}

for (const [job, result] of Object.entries(results)) {
  const needed = applicable.has(job);
  lines.push(`| ${job} | ${needed ? "yes" : "no"} | ${result} |`);
  if (!needed) {
    if (result === "failure") {
      failed = true;
    }
    continue;
  }
  if (result === "skipped") {
    failed = true;
    continue;
  }
  if (result !== "success") failed = true;
}

lines.push("");
lines.push(`Change class: \`${selection.changeClass ?? "n/a"}\``);
lines.push(`Conservative: ${selection.conservative ? "yes" : "no"}`);
if (Array.isArray(selection.reasons)) {
  lines.push("");
  lines.push("Reasons:");
  for (const reason of selection.reasons) lines.push(`- ${reason}`);
}

const summary = process.env.GITHUB_STEP_SUMMARY;
if (summary) {
  const fs = await import("node:fs");
  fs.appendFileSync(summary, lines.join("\n") + "\n");
}

console.log(lines.join("\n"));
if (failed) {
  console.error("Aggregate required check failed");
  process.exit(1);
}
