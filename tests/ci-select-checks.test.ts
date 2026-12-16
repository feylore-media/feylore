import { describe, expect, it } from "vitest";
import { selectRoutineChecks } from "../src/shared/ci-select-checks.js";

describe("CI change-aware selection", () => {
  it("falls back broadly for empty and unknown paths", () => {
    expect(selectRoutineChecks([]).conservative).toBe(true);
    expect(selectRoutineChecks([]).jobs).toEqual([
      "quality",
      "sql",
      "frontend",
      "backend",
      "api",
      "docker",
    ]);
    const unknown = selectRoutineChecks(["random/bin/tool.exe"]);
    expect(unknown.changeClass).toBe("unknown");
    expect(unknown.conservative).toBe(true);
    expect(unknown.jobs).toContain("backend");
    expect(unknown.jobs).toContain("api");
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

  it("selects quality-only for documentation", () => {
    const result = selectRoutineChecks([
      "docs/INGESTION.md",
      "docs/todo.md",
      "AGENTS.md",
    ]);
    expect(result.changeClass).toBe("documentation");
    expect(result.jobs).toEqual(["quality"]);
  });

  it("selects backend for ingestion-focused changes", () => {
    const result = selectRoutineChecks([
      "src/server/modules/ingest/pipeline.ts",
      "tests/ingestion-automatic-groups.test.ts",
      "docs/INGESTION-CROSS-MODULE.md",
    ]);
    expect(result.changeClass).toBe("ingestion");
    expect(result.jobs).toContain("quality");
    expect(result.jobs).toContain("backend");
    expect(result.jobs).not.toContain("docker");
  });

  it("selects frontend for shared modules used by web", () => {
    const result = selectRoutineChecks(["src/shared/ratings.ts"]);
    expect(result.jobs).toContain("quality");
    expect(result.jobs).toContain("frontend");
    expect(result.jobs).toContain("backend");
  });

  it("selects frontend on ingestion-focused shared module changes", () => {
    const result = selectRoutineChecks([
      "src/shared/media-formats.ts",
      "docs/INGESTION.md",
    ]);
    expect(result.changeClass).toBe("ingestion");
    expect(result.jobs).toContain("backend");
    expect(result.jobs).toContain("frontend");
    expect(result.jobs).not.toContain("docker");
  });

  it("selects api for music/metadata ingest API partition tests", () => {
    const music = selectRoutineChecks(["tests/music-ingest.test.ts"]);
    expect(music.jobs).toContain("api");
    expect(music.jobs).toContain("backend");
    const metadata = selectRoutineChecks(["tests/metadata-ingest.test.ts"]);
    expect(metadata.jobs).toContain("api");
  });

  it("broadens for shared infrastructure", () => {
    const result = selectRoutineChecks([
      "src/server/modules/jobs/execution.ts",
      "package.json",
    ]);
    expect(result.changeClass).toBe("shared-infrastructure");
    expect(result.conservative).toBe(true);
    expect(result.jobs).toEqual([
      "quality",
      "sql",
      "frontend",
      "backend",
      "api",
      "docker",
    ]);
  });

  it("runs api for http and drizzle changes", () => {
    const result = selectRoutineChecks([
      "src/server/http/ingest-routes.ts",
      "drizzle/0085_ingestion_reporting.sql",
    ]);
    expect(result.jobs).toContain("sql");
    expect(result.jobs).toContain("api");
    expect(result.jobs).toContain("quality");
  });

  it("evaluates the complete file set rather than a single path", () => {
    const result = selectRoutineChecks([
      "docs/readme.md",
      "src/web/app/App.tsx",
      "src/server/modules/books/service.ts",
    ]);
    expect(result.jobs).toContain("frontend");
    expect(result.jobs).toContain("backend");
  });

  it("selects domain backend without forcing docker", () => {
    const result = selectRoutineChecks([
      "src/server/modules/books/service.ts",
      "tests/books-identity.test.ts",
    ]);
    expect(result.jobs).toContain("quality");
    expect(result.jobs).toContain("backend");
    expect(result.jobs).not.toContain("docker");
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
    expect(renamed.jobs).toContain("backend");
  });

  it("falls back for unknown paths mixed with docs", () => {
    const result = selectRoutineChecks([
      "docs/INGESTION.md",
      "vendor/opaque/tool.bin",
    ]);
    expect(result.changeClass).toBe("unknown");
    expect(result.conservative).toBe(true);
    expect(result.jobs).toEqual([
      "quality",
      "sql",
      "frontend",
      "backend",
      "api",
      "docker",
    ]);
  });
});
