import { it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
it("upgrades existing mount registration through Wave A and repeats startup safely", async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const admin = createPool(url.toString());
  const name = "feylore_admin_upgrade_test_" + randomUUID().replaceAll("-", "");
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
      (entry: { idx: number }) => entry.idx < 88,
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
    const mount = randomUUID();
    await pool.query(
      "INSERT INTO storage_locations(id,name,kind,root_path,hash_enabled,operations) VALUES($1,'Existing external','external','/fixture/external',false,'{\"write\":false,\"move\":false,\"delete\":false,\"hardlink\":false}')",
      [mount],
    );
    await Promise.all([
      applyStartupMigrations(pool),
      applyStartupMigrations(pool),
    ]);
    await applyStartupMigrations(pool);
    expect(
      (
        await pool.query(
          "SELECT processing_enabled,revision,external_manager,hash_enabled,kind FROM storage_locations WHERE id=$1",
          [mount],
        )
      ).rows,
    ).toEqual([
      {
        processing_enabled: true,
        revision: 0,
        external_manager: null,
        hash_enabled: false,
        kind: "external",
      },
    ]);
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
    await fs.rm(folder, { recursive: true, force: true });
  }
}, 60000);
