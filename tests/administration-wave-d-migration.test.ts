import { it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
it("upgrades populated Wave C audit records without inventing outcomes, repeatedly and concurrently", async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  if (!url.pathname.includes("test"))
    throw new Error("Isolated test database required");
  const admin = createPool(url.toString()),
    name = "feylore_wave_d_upgrade_test_" + randomUUID().replaceAll("-", "");
  await admin.query(`CREATE DATABASE "${name}"`);
  url.pathname = "/" + name;
  const pool = createPool(url.toString()),
    folder = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-wave-d-migrations-"),
    );
  try {
    const journal = JSON.parse(
      await fs.readFile("drizzle/meta/_journal.json", "utf8"),
    );
    journal.entries = journal.entries.filter(
      (e: { idx: number }) => e.idx <= 90,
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
    const id = randomUUID();
    await pool.query(
      "INSERT INTO audit_events(id,type,resource_type,resource_id,payload) VALUES($1,'fixture.legacy','system','fixture','{\"revision\":1}')",
      [id],
    );
    const before = (
      await pool.query("SELECT * FROM audit_events WHERE id=$1", [id])
    ).rows[0];
    await Promise.all([
      applyStartupMigrations(pool),
      applyStartupMigrations(pool),
    ]);
    await applyStartupMigrations(pool);
    expect(
      (await pool.query("SELECT * FROM audit_events WHERE id=$1", [id]))
        .rows[0],
    ).toEqual({ ...before, outcome: "recorded" });
    expect(
      (
        await pool.query(
          "SELECT to_regclass('audit_events_page') page,to_regclass('audit_events_actor_page') actor",
        )
      ).rows[0],
    ).toEqual({ page: "audit_events_page", actor: "audit_events_actor_page" });
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
    const resolved = path.resolve(folder);
    if (
      path.dirname(resolved) === path.resolve(os.tmpdir()) &&
      path.basename(resolved).startsWith("feylore-wave-d-migrations-")
    )
      await fs.rm(resolved, { recursive: true, force: true });
  }
}, 60000);
