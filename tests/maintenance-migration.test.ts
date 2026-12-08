import { it, expect } from "vitest";
import { maintenancePolicySchema } from "../src/shared/maintenance.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
it("upgrades populated scheduling state through maintenance migration and repeats startup safely", async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const admin = createPool(url.toString());
  const name =
    "feylore_maintenance_upgrade_test_" + randomUUID().replaceAll("-", "");
  await admin.query(`CREATE DATABASE "${name}"`);
  url.pathname = "/" + name;
  const pool = createPool(url.toString());
  const folder = await fs.mkdtemp(
    path.join(os.tmpdir(), "feylore-migrations-"),
  );
  try {
    const journal = JSON.parse(
      await fs.readFile("drizzle/meta/_journal.json", "utf8"),
    );
    journal.entries = journal.entries.filter(
      (entry: { idx: number }) => entry.idx < 87,
    );
    await fs.mkdir(path.join(folder, "meta"));
    await fs.writeFile(
      path.join(folder, "meta/_journal.json"),
      JSON.stringify(journal),
    );
    for (const entry of journal.entries)
      await fs.copyFile(
        `drizzle/${entry.tag}.sql`,
        path.join(folder, entry.tag + ".sql"),
      );
    await migrate(drizzle(pool), { migrationsFolder: folder });
    const run = randomUUID();
    await pool.query(
      "INSERT INTO job_runs(id,type,task_key,status) VALUES($1::uuid,'stats.backfill',$1::text,'completed')",
      [run],
    );
    await pool.query(
      "INSERT INTO search_documents(id,entity_type,entity_id,title) VALUES(gen_random_uuid(),'book','upgrade-marker','Preserved search')",
    );
    await Promise.all([
      applyStartupMigrations(pool),
      applyStartupMigrations(pool),
    ]);
    await applyStartupMigrations(pool);
    expect(
      (
        await pool.query("SELECT conflict_scopes FROM job_runs WHERE id=$1", [
          run,
        ])
      ).rows,
    ).toEqual([{ conflict_scopes: [] }]);
    expect(
      (
        await pool.query(
          "SELECT title,indexed_at FROM search_documents WHERE entity_id='upgrade-marker'",
        )
      ).rows,
    ).toEqual([{ title: "Preserved search", indexed_at: new Date(0) }]);
    expect(
      maintenancePolicySchema.parse(
        (
          await pool.query(
            "SELECT value FROM system_settings WHERE key='maintenance.policy.v1'",
          )
        ).rows[0].value,
      ).backup.enabled,
    ).toBe(false);
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
    await fs.rm(folder, { recursive: true, force: true });
  }
}, 60000);
