import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";

const script = path.resolve("scripts/ci/aggregate-required.mjs");

const ALL_SKIPPED = {
  RESULT_SELECT: "success",
  RESULT_QUALITY: "skipped",
  RESULT_SQL: "skipped",
  RESULT_FRONTEND: "skipped",
  RESULT_BACKEND_UNIT: "skipped",
  RESULT_DB_MIGRATIONS: "skipped",
  RESULT_INTEGRATION_CORE: "skipped",
  RESULT_INTEGRATION_MEDIA: "skipped",
  RESULT_INTEGRATION_USER: "skipped",
  RESULT_INTEGRATION_INGESTION_CORE: "skipped",
  RESULT_INTEGRATION_INGESTION_MEDIA: "skipped",
  RESULT_INTEGRATION_RECOVERY: "skipped",
  RESULT_DOCKER: "skipped",
};

function run(env: Record<string, string>) {
  return spawnSync(process.execPath, [script], {
    env: { ...process.env, ...ALL_SKIPPED, ...env },
    encoding: "utf8",
  });
}

const baseSelection = JSON.stringify({
  jobs: ["quality", "frontend"],
  changeClass: "frontend",
  reasons: ["frontend-only"],
  conservative: false,
});

describe("CI aggregate required check", () => {
  it("passes when applicable jobs succeed and others are skipped", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_QUALITY: "success",
      RESULT_FRONTEND: "success",
    });
    expect(result.status).toBe(0);
  });

  it("fails when an applicable job fails", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_QUALITY: "success",
      RESULT_FRONTEND: "failure",
    });
    expect(result.status).toBe(1);
  });

  it("fails when an applicable job is cancelled", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_QUALITY: "cancelled",
      RESULT_FRONTEND: "success",
    });
    expect(result.status).toBe(1);
  });

  it("fails when an applicable job is unexpectedly skipped", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_QUALITY: "skipped",
      RESULT_FRONTEND: "success",
    });
    expect(result.status).toBe(1);
  });

  it("fails when an applicable decomposed integration job is skipped or fails", () => {
    const selection = JSON.stringify({
      jobs: ["quality", "sql", "backend-unit", "integration-recovery"],
      changeClass: "ingestion",
      reasons: ["ingestion"],
      conservative: false,
    });
    const skippedRecovery = run({
      SELECTION_JSON: selection,
      RESULT_QUALITY: "success",
      RESULT_SQL: "success",
      RESULT_BACKEND_UNIT: "success",
      RESULT_INTEGRATION_RECOVERY: "skipped",
    });
    expect(skippedRecovery.status).toBe(1);

    const passedRecovery = run({
      SELECTION_JSON: selection,
      RESULT_QUALITY: "success",
      RESULT_SQL: "success",
      RESULT_BACKEND_UNIT: "success",
      RESULT_INTEGRATION_RECOVERY: "success",
    });
    expect(passedRecovery.status).toBe(0);
  });

  it("fails when select itself fails", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_SELECT: "failure",
    });
    expect(result.status).toBe(1);
  });

  it("treats intentionally skipped inapplicable jobs as success", () => {
    const result = run({
      SELECTION_JSON: JSON.stringify({
        jobs: ["quality"],
        changeClass: "documentation",
        reasons: ["docs"],
        conservative: false,
      }),
      RESULT_QUALITY: "success",
    });
    expect(result.status).toBe(0);
  });
});
