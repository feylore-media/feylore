import { describe, expect, it } from "vitest";
import { selectRoutineChecks } from "../src/shared/ci-select-checks.js";

const ALL_JOBS = [
  "quality",
  "sql",
  "frontend",
  "backend-unit",
  "db-migrations",
  "integration-core",
  "integration-media",
  "integration-user",
  "integration-ingestion-core",
  "integration-ingestion-media",
  "integration-recovery",
  "docker",
];

describe("CI change-aware selection", () => {
  it("falls back broadly for empty and unknown paths", () => {
    expect(selectRoutineChecks([]).conservative).toBe(true);
    expect(selectRoutineChecks([]).jobs).toEqual(ALL_JOBS);
    const unknown = selectRoutineChecks(["random/bin/tool.exe"]);
    expect(unknown.changeClass).toBe("unknown");
    expect(unknown.conservative).toBe(true);
    expect(unknown.jobs).toEqual(ALL_JOBS);
  });

  it("selects frontend-only for web changes", () => {
    const result = selectRoutineChecks([
      "src/web/app/router.tsx",
      "tests/web/theme.test.ts",
      "docs/DESIGN-SYSTEM.md",
    ]);
    expect(result.changeClass).toBe("frontend");
    expect(result.jobs).toEqual(["quality", "frontend"]);
    expect(result.conservative).toBe(false);
  });

  it("selects quality-only for documentation and CodeRabbit config", () => {
    const result = selectRoutineChecks([
      "docs/ARCHITECTURE.md",
      "docs/todo.md",
      "AGENTS.md",
      ".coderabbit.yaml",
    ]);
    expect(result.changeClass).toBe("documentation");
    expect(result.jobs).toEqual(["quality"]);
  });

  it("selects intake and recovery jobs for intake and media-processing changes", () => {
    const result = selectRoutineChecks([
      "src/server/modules/intake/service.ts",
      "src/server/modules/media-extraction/archive.ts",
      "tests/intake-registration.test.ts",
    ]);
    expect(result.changeClass).toBe("ingestion");
    expect(result.jobs).toEqual([
      "quality",
      "sql",
      "backend-unit",
      "integration-ingestion-core",
      "integration-ingestion-media",
      "integration-recovery",
    ]);
    expect(result.jobs).not.toContain("docker");
  });

  it("selects frontend for shared modules used by web", () => {
    const result = selectRoutineChecks(["src/shared/ratings.ts"]);
    expect(result.jobs).toContain("quality");
    expect(result.jobs).toContain("sql");
    expect(result.jobs).toContain("frontend");
    expect(result.jobs).toContain("backend-unit");
  });

  it("selects frontend on intake-focused shared module changes", () => {
    const result = selectRoutineChecks([
      "src/shared/intake.ts",
      "docs/ARCHITECTURE.md",
    ]);
    expect(result.changeClass).toBe("ingestion");
    expect(result.jobs).toContain("integration-ingestion-core");
    expect(result.jobs).toContain("integration-ingestion-media");
    expect(result.jobs).toContain("integration-recovery");
    expect(result.jobs).toContain("frontend");
    expect(result.jobs).not.toContain("docker");
  });

  it("selects media integration for books, music, and metadata domain changes", () => {
    const result = selectRoutineChecks([
      "src/server/modules/books/service.ts",
      "tests/music-ingest.test.ts",
      "tests/metadata-enrichment.test.ts",
    ]);
    expect(result.jobs).toEqual([
      "quality",
      "sql",
      "backend-unit",
      "integration-media",
    ]);
    expect(result.jobs).not.toContain("docker");
  });

  it("selects user integration for clubs and reading-progress changes", () => {
    const result = selectRoutineChecks([
      "src/server/modules/clubs/service.ts",
      "tests/reading-progress-api.test.ts",
    ]);
    expect(result.jobs).toEqual([
      "quality",
      "sql",
      "backend-unit",
      "integration-user",
    ]);
  });

  it("selects core integration for http and admin changes", () => {
    const result = selectRoutineChecks([
      "src/server/http/intake-routes.ts",
      "tests/admin-users-roles.test.ts",
    ]);
    expect(result.jobs).toEqual([
      "quality",
      "sql",
      "backend-unit",
      "integration-core",
    ]);
  });

  it("broadens for shared infrastructure and drizzle migrations", () => {
    const infra = selectRoutineChecks([
      "src/server/modules/jobs/execution.ts",
      "package.json",
    ]);
    expect(infra.changeClass).toBe("shared-infrastructure");
    expect(infra.conservative).toBe(true);
    expect(infra.jobs).toEqual(ALL_JOBS);

    const migration = selectRoutineChecks([
      "drizzle/0100_enable_personal_hardcover_default.sql",
    ]);
    expect(migration.changeClass).toBe("shared-infrastructure");
    expect(migration.jobs).toContain("sql");
    expect(migration.jobs).toContain("db-migrations");
    expect(migration.jobs).toContain("integration-recovery");
  });

  it("evaluates the complete file set rather than a single path", () => {
    const result = selectRoutineChecks([
      "docs/readme.md",
      "src/web/app/App.tsx",
      "src/server/modules/books/service.ts",
    ]);
    expect(result.jobs).toContain("frontend");
    expect(result.jobs).toContain("backend-unit");
    expect(result.jobs).toContain("integration-media");
  });

  it("broadens for dependency lockfile changes", () => {
    const result = selectRoutineChecks(["pnpm-lock.yaml"]);
    expect(result.changeClass).toBe("shared-infrastructure");
    expect(result.conservative).toBe(true);
    expect(result.jobs).toContain("docker");
  });

  it("handles deleted and renamed paths from a full PR diff", () => {
    const deleted = selectRoutineChecks([
      "src/web/app/pages/ObsoletePage.tsx",
      "docs/old-note.md",
    ]);
    expect(deleted.changeClass).toBe("frontend");
    expect(deleted.jobs).toEqual(["quality", "frontend"]);

    const renamed = selectRoutineChecks([
      "src/server/modules/books/legacy-service.ts",
      "src/server/modules/books/service.ts",
    ]);
    expect(renamed.jobs).toContain("backend-unit");
    expect(renamed.jobs).toContain("integration-media");
  });

  it("falls back for unknown paths mixed with docs", () => {
    const result = selectRoutineChecks([
      "docs/INGESTION.md",
      "vendor/opaque/tool.bin",
    ]);
    expect(result.changeClass).toBe("unknown");
    expect(result.conservative).toBe(true);
    expect(result.jobs).toEqual(ALL_JOBS);
  });
});
