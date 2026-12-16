import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import { createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";

it("adds reverse discovery indexes to a populated pre-D5 database", async () => {
  const baseUrl = new URL(process.env.TEST_DATABASE_URL!);
  if (!baseUrl.pathname.includes("test"))
    throw new Error("Isolated test database required");
  const admin = createPool(baseUrl.toString());
  const name = `feylore_shelf_reverse_upgrade_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE "${name}"`);
  const upgradeUrl = new URL(baseUrl);
  upgradeUrl.pathname = `/${name}`;
  const pool = createPool(upgradeUrl.toString());
  const migrationsFolder = await fs.mkdtemp(
    path.join(os.tmpdir(), "feylore-shelf-reverse-migrations-"),
  );
  try {
    const journal = JSON.parse(
      await fs.readFile("drizzle/meta/_journal.json", "utf8"),
    );
    journal.entries = journal.entries.filter(
      (entry: { idx: number }) => entry.idx <= 100,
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
      [ownerId, `${ownerId}@example.test`, `reverse_${ownerId}`, "Shelf Owner"],
    );
    await pool.query(
      "INSERT INTO shelves(id,owner_user_id,name) VALUES($1,$2,$3)",
      [shelfId, ownerId, "Existing Shelf"],
    );
    await pool.query(
      "INSERT INTO shelf_items(shelf_id,subject_type,subject_id) VALUES($1,'book','portable-work-id')",
      [shelfId],
    );

    await applyStartupMigrations(pool);
    expect(
      (
        await pool.query(
          "SELECT subject_type,subject_id FROM shelf_items WHERE shelf_id=$1",
          [shelfId],
        )
      ).rows,
    ).toEqual([{ subject_type: "book", subject_id: "portable-work-id" }]);
    expect(
      (
        await pool.query(
          "SELECT to_regclass('shelf_items_subject_shelf_idx') AS direct,to_regclass('media_order_revision_entries_subject_idx') AS order_entry",
        )
      ).rows[0],
    ).toEqual({
      direct: "shelf_items_subject_shelf_idx",
      order_entry: "media_order_revision_entries_subject_idx",
    });
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
    const resolved = path.resolve(migrationsFolder);
    if (
      path.dirname(resolved) === path.resolve(os.tmpdir()) &&
      path.basename(resolved).startsWith("feylore-shelf-reverse-migrations-")
    )
      await fs.rm(resolved, { recursive: true, force: true });
  }
}, 120000);
