import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import { createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";

it("adds Shelf artwork to a populated pre-D4 database without changing existing Shelves", async () => {
  const baseUrl = new URL(process.env.TEST_DATABASE_URL!);
  if (!baseUrl.pathname.includes("test"))
    throw new Error("Isolated test database required");
  const admin = createPool(baseUrl.toString());
  const databaseName =
    "feylore_shelf_artwork_upgrade_" + randomUUID().replaceAll("-", "");
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  const upgradeUrl = new URL(baseUrl);
  upgradeUrl.pathname = "/" + databaseName;
  const pool = createPool(upgradeUrl.toString());
  const migrationsFolder = await fs.mkdtemp(
    path.join(os.tmpdir(), "feylore-shelf-artwork-migrations-"),
  );
  try {
    const journal = JSON.parse(
      await fs.readFile("drizzle/meta/_journal.json", "utf8"),
    );
    journal.entries = journal.entries.filter(
      (entry: { idx: number }) => entry.idx <= 102,
    );
    await fs.mkdir(path.join(migrationsFolder, "meta"));
    await fs.writeFile(
      path.join(migrationsFolder, "meta/_journal.json"),
      JSON.stringify(journal),
    );
    for (const entry of journal.entries) {
      await fs.copyFile(
        `drizzle/${entry.tag}.sql`,
        path.join(migrationsFolder, `${entry.tag}.sql`),
      );
    }
    await migrate(drizzle(pool), { migrationsFolder });

    const ownerId = randomUUID();
    const shelfId = randomUUID();
    await pool.query(
      "INSERT INTO users(id,email,username,display_name) VALUES($1,$2,$3,$4)",
      [ownerId, `${ownerId}@example.test`, `shelf_${ownerId}`, "Shelf Owner"],
    );
    await pool.query(
      "INSERT INTO shelves(id,owner_user_id,name) VALUES($1,$2,$3)",
      [shelfId, ownerId, "Existing Shelf"],
    );

    await applyStartupMigrations(pool);
    const shelf = (
      await pool.query(
        "SELECT id,name,artwork_mode,artwork_file_id,artwork_subject_type,artwork_subject_id FROM shelves WHERE id=$1",
        [shelfId],
      )
    ).rows[0];
    expect(shelf).toEqual({
      id: shelfId,
      name: "Existing Shelf",
      artwork_mode: "icon",
      artwork_file_id: null,
      artwork_subject_type: null,
      artwork_subject_id: null,
    });
    await pool.query(
      "UPDATE shelves SET artwork_mode='automatic' WHERE id=$1",
      [shelfId],
    );
    expect(
      (
        await pool.query("SELECT artwork_mode FROM shelves WHERE id=$1", [
          shelfId,
        ])
      ).rows[0]?.artwork_mode,
    ).toBe("automatic");
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
    await admin.end();
    const resolved = path.resolve(migrationsFolder);
    if (
      path.dirname(resolved) === path.resolve(os.tmpdir()) &&
      path.basename(resolved).startsWith("feylore-shelf-artwork-migrations-")
    )
      await fs.rm(resolved, { recursive: true, force: true });
  }
}, 120000);
