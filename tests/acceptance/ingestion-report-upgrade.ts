import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createPool } from "../../src/server/db/client.js";
import { applyStartupMigrations } from "../../src/server/db/startup-migrations.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("Fresh isolated test database required");
const pool = createPool(url),
  temporary = await fs.mkdtemp(
    path.join(os.tmpdir(), "feylore-ing18-upgrade-"),
  );
try {
  assert.equal(
    (await pool.query("SELECT to_regclass('public.ingest_items') name")).rows[0]
      .name,
    null,
    "database must be empty",
  );
  await fs.cp("drizzle", temporary, { recursive: true });
  const journalPath = path.join(temporary, "meta/_journal.json"),
    journal = JSON.parse(await fs.readFile(journalPath, "utf8"));
  journal.entries = journal.entries.filter(
    (entry: { idx: number }) => entry.idx < 85,
  );
  await fs.writeFile(journalPath, JSON.stringify(journal));
  await migrate(drizzle(pool), { migrationsFolder: temporary });
  const storage = randomUUID(),
    item = randomUUID(),
    batch = randomUUID();
  await pool.query(
    "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Upgrade fixture','unused-test-root')",
    [storage],
  );
  await pool.query(
    "INSERT INTO ingestion_batches(id,discovery_closed) VALUES($1,true)",
    [batch],
  );
  await pool.query(
    `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,batch_id,status,execution_state,publication_state,enrichment_state,policy_snapshot)
    VALUES($1::uuid,'upload',$1::text,'source.epub',$2,'source.epub',$3,'completed','settled','published','pending','{"processing":{"conversion":{"enabled":false}}}')`,
    [item, storage, batch],
  );
  const before = (
    await pool.query(
      "SELECT id,status,execution_state,publication_state,enrichment_state,policy_snapshot,source_path FROM ingest_items WHERE id=$1",
      [item],
    )
  ).rows;
  await applyStartupMigrations(pool);
  await applyStartupMigrations(pool);
  assert.deepEqual(
    (
      await pool.query(
        "SELECT id,status,execution_state,publication_state,enrichment_state,policy_snapshot,source_path FROM ingest_items WHERE id=$1",
        [item],
      )
    ).rows,
    before,
  );
  assert.equal(
    (
      await pool.query(
        "SELECT report_outcome FROM ingestion_item_reports WHERE id=$1",
        [item],
      )
    ).rows[0].report_outcome,
    "completed_deferred",
  );
  assert.equal(
    (
      await pool.query(
        "SELECT report_checked_at FROM ingestion_batches WHERE id=$1",
        [batch],
      )
    ).rows[0].report_checked_at,
    null,
  );
  console.log(
    "Populated 0084 to 0085 upgrade and repeated startup passed; durable ingestion state preserved",
  );
} finally {
  await pool.end();
  await fs.rm(temporary, { recursive: true, force: true });
}
