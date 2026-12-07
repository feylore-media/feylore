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
    path.join(os.tmpdir(), "feylore-tasks-upgrade-"),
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
    (entry: { idx: number }) => entry.idx < 86,
  );
  await fs.writeFile(journalPath, JSON.stringify(journal));
  await migrate(drizzle(pool), { migrationsFolder: temporary });
  const run = randomUUID();
  await pool.query(
    `INSERT INTO job_runs(id,type,task_key,status,operation_key,correlation_id,payload) VALUES($1::uuid,'search.index','upgrade-fixture','completed',$1::text,$1,'{}')`,
    [run],
  );
  const before = (
    await pool.query(
      "SELECT id,type,task_key,status,operation_key,correlation_id,payload FROM job_runs WHERE id=$1",
      [run],
    )
  ).rows;
  await applyStartupMigrations(pool);
  await applyStartupMigrations(pool);
  assert.deepEqual(
    (
      await pool.query(
        "SELECT id,type,task_key,status,operation_key,correlation_id,payload FROM job_runs WHERE id=$1",
        [run],
      )
    ).rows,
    before,
  );
  assert.deepEqual(
    (
      await pool.query(
        "SELECT configuration_snapshot,definition_snapshot,control_state,parent_run_id FROM job_runs WHERE id=$1",
        [run],
      )
    ).rows,
    [
      {
        configuration_snapshot: {},
        definition_snapshot: {},
        control_state: "active",
        parent_run_id: null,
      },
    ],
  );
  assert.equal(
    (await pool.query("SELECT to_regclass('task_schedules') name")).rows[0]
      .name,
    "task_schedules",
  );
  console.log(
    "Populated 0085 to 0086 upgrade and repeated startup passed; durable task history preserved",
  );
} finally {
  await pool.end();
  await fs.rm(temporary, { recursive: true, force: true });
}
