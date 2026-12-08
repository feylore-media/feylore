import { it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";

it("upgrades populated Wave B task history without rewriting evidence and repeats startup", async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  if (!url.pathname.includes("test"))
    throw new Error("Isolated test database required");
  const admin = createPool(url.toString()),
    name = "feylore_wave_c_upgrade_test_" + randomUUID().replaceAll("-", "");
  await admin.query(`CREATE DATABASE "${name}"`);
  url.pathname = "/" + name;
  const pool = createPool(url.toString()),
    folder = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-wave-c-migrations-"),
    );
  try {
    const journal = JSON.parse(
      await fs.readFile("drizzle/meta/_journal.json", "utf8"),
    );
    journal.entries = journal.entries.filter(
      (e: { idx: number }) => e.idx <= 88,
    );
    await fs.mkdir(path.join(folder, "meta"));
    await fs.writeFile(
      path.join(folder, "meta/_journal.json"),
      JSON.stringify(journal),
    );
    for (const e of journal.entries)
      await fs.copyFile(
        `drizzle/${e.tag}.sql`,
        path.join(folder, e.tag + ".sql"),
      );
    await migrate(drizzle(pool), { migrationsFolder: folder });
    const run = randomUUID(),
      attempt = randomUUID(),
      worker = randomUUID();
    await pool.query(
      `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,status,outcome,completed_at,error) VALUES($1::uuid,'metadata.cache.cleanup',$1::text,$1::text,$1::uuid,'failed','permanent',now(),'fixture_failure')`,
      [run],
    );
    await pool.query(
      "INSERT INTO job_execution_attempts(id,run_id,worker_id,outcome,reason,finished_at) VALUES($1,$2,$3,'permanent','fixture_failure',now())",
      [attempt, run, worker],
    );
    const before = (
      await pool.query(
        "SELECT id,run_id,worker_id,outcome,reason,finished_at FROM job_execution_attempts WHERE id=$1",
        [attempt],
      )
    ).rows;
    await Promise.all([
      applyStartupMigrations(pool),
      applyStartupMigrations(pool),
    ]);
    await applyStartupMigrations(pool);
    expect(
      (
        await pool.query(
          "SELECT id,run_id,worker_id,outcome,reason,finished_at FROM job_execution_attempts WHERE id=$1",
          [attempt],
        )
      ).rows,
    ).toEqual(before);
    expect(
      (await pool.query("SELECT status,error FROM job_runs WHERE id=$1", [run]))
        .rows[0],
    ).toEqual({ status: "failed", error: "fixture_failure" });
    expect(
      (
        await pool.query(
          "SELECT to_regclass('operational_logs') name,to_regclass('job_attempt_observation') index_name",
        )
      ).rows[0],
    ).toEqual({
      name: "operational_logs",
      index_name: "job_attempt_observation",
    });
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
    await fs.rm(folder, { recursive: true, force: true });
  }
}, 60000);
