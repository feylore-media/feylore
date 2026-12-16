import { readFile, appendFile } from "node:fs/promises";
import path from "node:path";

/**
 * Append a Vitest JSON report summary (including slowest test files) to GITHUB_STEP_SUMMARY.
 * Never exits non-zero: missing or invalid input produces an informative note only
 * so reporting cannot obscure the original test failure or flip a failing run green.
 */
const reportPath = process.argv[2];
const label = process.argv[3] ?? "Tests";
const summaryPath = process.env.GITHUB_STEP_SUMMARY;

function formatDurationMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "n/a";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function extractSlowestFiles(report, limit = 10) {
  if (!Array.isArray(report.testResults)) return [];
  const cwd = process.cwd();
  return report.testResults
    .map((suite) => {
      const start = Number(suite.startTime);
      const end = Number(suite.endTime);
      const durationMs =
        Number.isFinite(start) && Number.isFinite(end) && end >= start
          ? end - start
          : Number.isFinite(Number(suite.duration))
            ? Number(suite.duration)
            : 0;
      const rawName = String(suite.name ?? "unknown");
      const name = rawName.startsWith(cwd)
        ? path.relative(cwd, rawName).replaceAll("\\", "/")
        : rawName.replaceAll("\\", "/");
      const assertions = Array.isArray(suite.assertionResults)
        ? suite.assertionResults.length
        : 0;
      return {
        name,
        durationMs,
        assertions,
        status: suite.status ?? "unknown",
      };
    })
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, limit);
}

async function main() {
  if (!summaryPath) {
    console.log("GITHUB_STEP_SUMMARY is unset; skipping summary write");
    return;
  }

  if (!reportPath) {
    await appendFile(
      summaryPath,
      `### ${label}\n\nNo report path provided.\n\n`,
    );
    return;
  }

  let report;
  try {
    report = JSON.parse(await readFile(reportPath, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await appendFile(
      summaryPath,
      `### ${label}\n\nCould not read report \`${reportPath}\`: ${reason}\n\n`,
    );
    return;
  }

  const passed = report.numPassedTests ?? 0;
  const failed = report.numFailedTests ?? 0;
  const skipped = report.numPendingTests ?? 0;
  const files = report.numTotalTestSuites ?? report.numTotalTests ?? "?";
  const slowest = extractSlowestFiles(report, 10);
  const totalFileMs = Array.isArray(report.testResults)
    ? report.testResults.reduce((acc, suite) => {
        const start = Number(suite.startTime);
        const end = Number(suite.endTime);
        return (
          acc +
          (Number.isFinite(start) && Number.isFinite(end) && end >= start
            ? end - start
            : 0)
        );
      }, 0)
    : null;

  const lines = [
    `### ${label}`,
    "",
    `| Result | Count |`,
    `| ------ | ----- |`,
    `| Passed | ${passed} |`,
    `| Failed | ${failed} |`,
    `| Skipped | ${skipped} |`,
    `| Suites/files | ${files} |`,
  ];

  if (totalFileMs !== null) {
    lines.push(`| Sum of file durations | ${formatDurationMs(totalFileMs)} |`);
  }

  if (slowest.length > 0) {
    lines.push(
      "",
      "<details>",
      `<summary>Top ${slowest.length} slowest test files</summary>`,
      "",
      `| File | Duration | Tests | Status |`,
      `| ---- | -------- | ----- | ------ |`,
    );
    for (const item of slowest) {
      lines.push(
        `| \`${item.name}\` | ${formatDurationMs(item.durationMs)} | ${item.assertions} | ${item.status} |`,
      );
    }
    lines.push("", "</details>");
  }

  lines.push("");
  await appendFile(summaryPath, lines.join("\n"));
}

main().catch(async (error) => {
  const reason = error instanceof Error ? error.message : String(error);
  console.log(`write-test-summary note: ${reason}`);
  if (summaryPath) {
    try {
      await appendFile(
        summaryPath,
        `### ${label}\n\nSummary writer encountered an error: ${reason}\n\n`,
      );
    } catch {
      // Ignore secondary summary failures.
    }
  }
});
