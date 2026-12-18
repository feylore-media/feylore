import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";
import { createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
import { generateId } from "../src/server/security/crypto.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

const databaseUrl = testDatabaseUrl();

describe("populated snapshot-to-head migration upgrade", () => {
  const dbName = `feylore_upgrade_test_${randomBytes(6).toString("hex")}`;
  let admin: pg.Client;
  let pool: pg.Pool;

  beforeAll(async () => {
    const url = new URL(databaseUrl);
    admin = new pg.Client({ connectionString: url.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    url.pathname = `/${dbName}`;
    pool = createPool(url.toString());
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await admin.end();
    }
  });

  it("upgrades a populated historical snapshot cleanly to HEAD and remains idempotent", async () => {
    const allMigrations = readMigrationFiles({ migrationsFolder: "./drizzle" });
    expect(allMigrations.length).toBeGreaterThan(10);

    // Apply historical snapshot (10 migrations before HEAD) directly.
    const snapshotCount = allMigrations.length - 10;
    const snapshotMigrations = allMigrations.slice(0, snapshotCount);

    await pool.query("CREATE SCHEMA IF NOT EXISTS drizzle");
    await pool.query(`
      CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
        id SERIAL PRIMARY KEY,
        hash text NOT NULL,
        created_at bigint
      )
    `);

    for (const migration of snapshotMigrations) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const stmt of migration.sql) {
          if (stmt.trim()) {
            await client.query(stmt);
          }
        }
        await client.query(
          "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
          [migration.hash, migration.folderMillis],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const beforeCount = (
      await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations",
      )
    ).rows[0]!.n;
    expect(beforeCount).toBe(snapshotCount);

    // Populate realistic user and system settings state at the historical snapshot.
    const userId = generateId();
    await pool.query(
      `INSERT INTO "users" ("id", "email", "username", "display_name", "password_hash")
       VALUES ($1, $2, $3, $4, $5)`,
      [
        userId,
        `${userId}@example.test`,
        userId,
        "Upgrade Snapshot User",
        "argon2-placeholder-hash",
      ],
    );

    const ratingsSetting = {
      externalPosting: {
        providers: [
          { key: "hardcover", enabled: false },
          { key: "goodreads", enabled: false },
        ],
      },
    };
    await pool.query(
      `INSERT INTO "system_settings" ("key", "value")
       VALUES ('ratings.system', $1::jsonb)
       ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value"`,
      [JSON.stringify(ratingsSetting)],
    );

    // Upgrade populated snapshot to HEAD.
    await applyStartupMigrations(pool);

    const afterCount = (
      await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations",
      )
    ).rows[0]!.n;
    expect(afterCount).toBe(allMigrations.length);

    // Existing populated user row survived upgrade intact.
    const userRow = (
      await pool.query<{ id: string; display_name: string }>(
        `SELECT "id", "display_name" FROM "users" WHERE "id" = $1`,
        [userId],
      )
    ).rows[0];
    expect(userRow).toEqual({
      id: userId,
      display_name: "Upgrade Snapshot User",
    });

    // Data migration 0100 updated the populated ratings.system setting cleanly.
    const settingRow = (
      await pool.query<{ value: typeof ratingsSetting }>(
        `SELECT "value" FROM "system_settings" WHERE "key" = 'ratings.system'`,
      )
    ).rows[0];
    const hardcover = settingRow?.value?.externalPosting?.providers?.find(
      (p) => p.key === "hardcover",
    );
    expect(hardcover?.enabled).toBe(true);

    // Re-running migrations at HEAD is idempotent.
    await expect(applyStartupMigrations(pool)).resolves.toBeUndefined();
    const idempotentCount = (
      await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations",
      )
    ).rows[0]!.n;
    expect(idempotentCount).toBe(allMigrations.length);
  }, 90000);
});
