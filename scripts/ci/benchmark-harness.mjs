import { readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";

/**
 * Benchmark a Vitest integration suite at 1, 2, and 4 workers (or custom list).
 * Usage:
 *   node scripts/ci/benchmark-harness.mjs --config vitest.integration.core.config.ts --workers 1,2,4
 */
function parseArgs(argv) {
  let config = "vitest.integration.migrations.config.ts";
  let workers = [1, 2, 4];
  let outFile = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--config" && argv[i + 1]) {
      config = argv[++i];
    } else if (argv[i] === "--workers" && argv[i + 1]) {
      workers = argv[++i]
        .split(",")
        .map((n) => Number.parseInt(n.trim(), 10))
        .filter((n) => Number.isFinite(n) && n >= 1);
    } else if (argv[i] === "--out" && argv[i + 1]) {
      outFile = argv[++i];
    }
  }
  return { config, workers, outFile };
}

async function runOne(config, workerCount) {
  const reportFile = `.vitest-bench-w${workerCount}-results.json`;
  const start = Date.now();
  const proc = spawnSync(
    "pnpm",
    [
      "exec",
      "vitest",
      "run",
      "--config",
      config,
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${reportFile}`,
    ],
    {
      env: {
        ...process.env,
        FEYLORE_TEST_WORKERS: String(workerCount),
        FEYLORE_TEST_TIMING_LOG: "1",
      },
      encoding: "utf8",
      shell: process.platform === "win32",
    },
  );
  const elapsedMs = Date.now() - start;

  const combined = `${proc.stdout ?? ""}\n${proc.stderr ?? ""}`;
  const templateMatch = combined.match(/migrated template \S+ in (\d+)ms/);
  const cloneMatches = [
    ...combined.matchAll(/cloned \S+ from \S+ in (\d+)ms/g),
  ];
  const cloneMs = cloneMatches.map((m) => Number(m[1]));

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let slowestFiles = [];
  try {
    const json = JSON.parse(await readFile(reportFile, "utf8"));
    passed = json.numPassedTests ?? 0;
    failed = json.numFailedTests ?? 0;
    skipped = json.numPendingTests ?? 0;
    if (Array.isArray(json.testResults)) {
      const cwd = process.cwd();
      slowestFiles = json.testResults
        .map((s) => ({
          file: String(s.name ?? "").startsWith(cwd)
            ? path.relative(cwd, String(s.name)).replaceAll("\\", "/")
            : String(s.name ?? ""),
          durationMs:
            Number.isFinite(s.startTime) && Number.isFinite(s.endTime)
              ? s.endTime - s.startTime
              : 0,
        }))
        .sort((a, b) => b.durationMs - a.durationMs)
        .slice(0, 5);
    }
  } catch {
    // Report file missing if Vitest aborted before writing JSON.
  }

  return {
    workers: workerCount,
    exitCode: proc.status ?? 1,
    elapsedMs,
    templateMigrationMs: templateMatch ? Number(templateMatch[1]) : null,
    cloneCount: cloneMs.length,
    avgCloneMs: cloneMs.length
      ? Math.round(cloneMs.reduce((a, b) => a + b, 0) / cloneMs.length)
      : null,
    passed,
    failed,
    skipped,
    slowestFiles,
  };
}

async function main() {
  const { config, workers, outFile } = parseArgs(process.argv.slice(2));
  const results = [];
  for (const w of workers) {
    console.log(`\n==> Benchmarking ${config} with FEYLORE_TEST_WORKERS=${w}`);
    const row = await runOne(config, w);
    results.push(row);
    console.log(
      `    workers=${w} exit=${row.exitCode} wall=${(row.elapsedMs / 1000).toFixed(2)}s passed=${row.passed} failed=${row.failed} skipped=${row.skipped} templateMs=${row.templateMigrationMs ?? "n/a"} avgCloneMs=${row.avgCloneMs ?? "n/a"}`,
    );
  }

  const lines = [
    `### Harness concurrency benchmark (\`${config}\`)`,
    "",
    `| Workers | Exit | Wall-clock | Passed | Failed | Skipped | Template migrate | Avg DB clone |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- |`,
  ];
  for (const r of results) {
    lines.push(
      `| ${r.workers} | ${r.exitCode} | ${(r.elapsedMs / 1000).toFixed(2)}s | ${r.passed} | ${r.failed} | ${r.skipped} | ${r.templateMigrationMs ?? "n/a"}ms | ${r.avgCloneMs ?? "n/a"}ms |`,
    );
  }
  const markdown = lines.join("\n") + "\n";
  console.log("\n" + markdown);

  if (outFile) {
    await writeFile(
      outFile,
      JSON.stringify({ config, results, markdown }, null, 2) + "\n",
      "utf8",
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
