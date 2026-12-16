import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function sha256Normalized(content: string): string {
  return createHash("sha256")
    .update(content.replace(/\r\n/g, "\n"), "utf8")
    .digest("hex");
}

describe("PostgreSQL SQL quality configuration and baseline", () => {
  it("pins SQLFluff, pglast, and Squawk versions in requirements-sql.txt", () => {
    const reqs = readFileSync("scripts/ci/requirements-sql.txt", "utf8");
    expect(reqs).toMatch(/^pglast==\d+\.\d+/m);
    expect(reqs).toMatch(/^sqlfluff==\d+\.\d+/m);
    expect(reqs).toMatch(/^squawk-cli==\d+\.\d+/m);
  });

  it("configures SQLFluff for PostgreSQL dialect", () => {
    const cfg = readFileSync(".sqlfluff", "utf8");
    expect(cfg).toMatch(/^\s*dialect\s*=\s*postgres\s*$/m);
  });

  it("configures Squawk for PostgreSQL 16", () => {
    const cfg = readFileSync(".squawk.toml", "utf8");
    expect(cfg).toMatch(/pg_version\s*=\s*"16\./);
  });

  it("preserves integrity of all baselined historical migrations", () => {
    const baseline = JSON.parse(
      readFileSync("scripts/sql-lint-baseline.json", "utf8"),
    ) as { migrations: Record<string, string> };
    const entries = Object.entries(baseline.migrations);
    expect(entries.length).toBeGreaterThanOrEqual(101);
    for (const [file, expectedHash] of entries) {
      expect(existsSync(file), `missing baselined migration: ${file}`).toBe(
        true,
      );
      const actualHash = sha256Normalized(readFileSync(file, "utf8"));
      expect(actualHash, `historical migration modified: ${file}`).toBe(
        expectedHash,
      );
    }
  });
});
