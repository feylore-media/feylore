import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { seed } from "../src/server/db/seed.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

describe("consolidated pre-release database baseline", () => {
  const url = testDatabaseUrl();
  const pool = createPool(url);
  const db = createDb(pool);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("creates clean lightweight intake tables and omits all retired ingestion pipeline tables and enums", async () => {
    const tables = (
      await pool.query<{ tablename: string }>(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
      )
    ).rows.map((r) => r.tablename);

    expect(tables).toContain("library_watch_roots");
    expect(tables).toContain("import_activity");
    expect(tables).toContain("books");
    expect(tables).toContain("representations");
    expect(tables).toContain("files");
    expect(tables).toContain("library_memberships");

    const retiredTables = [
      "ingest_roots",
      "ingest_items",
      "ingestion_batches",
      "ingestion_groups",
      "ingestion_group_members",
      "ingestion_artifacts",
      "ingestion_stage_attempts",
      "ingestion_transfer_intents",
      "ingestion_publication_intents",
      "ingestion_exception_acknowledgements",
    ];
    for (const retired of retiredTables) {
      expect(tables).not.toContain(retired);
    }

    const enums = (
      await pool.query<{ typname: string }>(
        "SELECT typname FROM pg_type WHERE typtype = 'e'",
      )
    ).rows.map((r) => r.typname);
    for (const retiredEnum of [
      "ingest_source_kind",
      "ingest_pipeline_status",
      "ingest_terminal_state",
      "ingest_file_lifecycle",
    ]) {
      expect(enums).not.toContain(retiredEnum);
    }
  });

  it("installs the task_parent_bound trigger and seeds baseline defaults idempotently", async () => {
    const triggers = await pool.query(
      "SELECT tgname FROM pg_trigger WHERE tgname = 'task_parent_bound'",
    );
    expect(triggers.rowCount).toBe(1);

    const defaults = await pool.query<{ key: string }>(
      "SELECT key FROM system_settings WHERE key IN ('tasks.platform.v1', 'maintenance.policy.v1')",
    );
    expect(defaults.rowCount).toBe(2);

    // Re-running seed must remain idempotent
    await expect(seed(db)).resolves.not.toThrow();
  });
});
