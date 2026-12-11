import { readFile, appendFile } from "node:fs/promises";

/**
 * Append a Vitest JSON report summary to GITHUB_STEP_SUMMARY.
 * Never exits non-zero: missing or invalid input produces a note only.
 */
const reportPath = process.argv[2];
const label = process.argv[3] ?? "Tests";
const summaryPath = process.env.GITHUB_STEP_SUMMARY;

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

  await appendFile(
    summaryPath,
    [
      `### ${label}`,
      "",
      `| Result | Count |`,
      `| ------ | ----- |`,
      `| Passed | ${passed} |`,
      `| Failed | ${failed} |`,
      `| Skipped | ${skipped} |`,
      `| Suites/files | ${files} |`,
      "",
    ].join("\n"),
  );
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
