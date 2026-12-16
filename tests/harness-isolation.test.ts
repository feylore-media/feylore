import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("test harness isolation and concurrency guardrails", () => {
  it("keeps fileParallelism disabled by default unless FEYLORE_TEST_WORKERS > 1", () => {
    const config = readFileSync("vitest.config.ts", "utf8");
    expect(config).toContain("FEYLORE_TEST_WORKERS");
    expect(config).toContain("fileParallelism: parallelWorkers > 1");
  });

  it("serializes template database cloning with an advisory lock and isolates per-file roots", () => {
    const helper = readFileSync(
      "tests/helpers/isolate-test-database.ts",
      "utf8",
    );
    expect(helper).toContain("pg_advisory_lock");
    expect(helper).toContain("pg_advisory_unlock");
    expect(helper).toContain("feylore-worker-");
    expect(helper).toContain("process.env.STORAGE_ROOT");
    expect(helper).toContain("process.env.INGEST_ROOT");
    expect(helper).toContain("process.env.LIBRARY_BOOKS_ROOT");
  });

  it("cleans up per-worker temporary roots during global teardown", () => {
    const globalSetup = readFileSync(
      "tests/helpers/require-test-database.ts",
      "utf8",
    );
    expect(globalSetup).toContain("feylore-worker-");
  });
});
