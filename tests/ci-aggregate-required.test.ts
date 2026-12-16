import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";

const script = path.resolve("scripts/ci/aggregate-required.mjs");

function run(env: Record<string, string>) {
  return spawnSync(process.execPath, [script], {
    env: { ...process.env, ...env },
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
      RESULT_SELECT: "success",
      RESULT_QUALITY: "success",
      RESULT_SQL: "skipped",
      RESULT_FRONTEND: "success",
      RESULT_BACKEND: "skipped",
      RESULT_API: "skipped",
      RESULT_DOCKER: "skipped",
    });
    expect(result.status).toBe(0);
  });

  it("fails when an applicable job fails", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_SELECT: "success",
      RESULT_QUALITY: "success",
      RESULT_FRONTEND: "failure",
      RESULT_BACKEND: "skipped",
      RESULT_API: "skipped",
      RESULT_DOCKER: "skipped",
    });
    expect(result.status).toBe(1);
  });

  it("fails when an applicable job is cancelled", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_SELECT: "success",
      RESULT_QUALITY: "cancelled",
      RESULT_SQL: "skipped",
      RESULT_FRONTEND: "success",
      RESULT_BACKEND: "skipped",
      RESULT_API: "skipped",
      RESULT_DOCKER: "skipped",
    });
    expect(result.status).toBe(1);
  });

  it("fails when an applicable job is unexpectedly skipped", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_SELECT: "success",
      RESULT_QUALITY: "skipped",
      RESULT_SQL: "skipped",
      RESULT_FRONTEND: "success",
      RESULT_BACKEND: "skipped",
      RESULT_API: "skipped",
      RESULT_DOCKER: "skipped",
    });
    expect(result.status).toBe(1);
  });

  it("fails when select itself fails", () => {
    const result = run({
      SELECTION_JSON: baseSelection,
      RESULT_SELECT: "failure",
      RESULT_QUALITY: "skipped",
      RESULT_SQL: "skipped",
      RESULT_FRONTEND: "skipped",
      RESULT_BACKEND: "skipped",
      RESULT_API: "skipped",
      RESULT_DOCKER: "skipped",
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
      RESULT_SELECT: "success",
      RESULT_QUALITY: "success",
      RESULT_SQL: "skipped",
      RESULT_FRONTEND: "skipped",
      RESULT_BACKEND: "skipped",
      RESULT_API: "skipped",
      RESULT_DOCKER: "skipped",
    });
    expect(result.status).toBe(0);
  });
});
