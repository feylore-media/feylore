import { testDatabaseUrl } from "./helpers/test-database.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { count, eq } from "drizzle-orm";
import pg from "pg";
import { createDb, createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
import { initializeSystemRecords } from "../src/server/db/system-seed.js";
import * as schema from "../src/server/db/schema.js";

const databaseUrl = testDatabaseUrl();

describe("required system initialization", () => {
  const databaseName = `feylore_system_test_${randomBytes(6).toString("hex")}`;
  let admin: pg.Client;
  let pool: pg.Pool;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    admin = new pg.Client({ connectionString: url.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    url.pathname = `/${databaseName}`;
    pool = createPool(url.toString());
    await applyStartupMigrations(pool);
  }, 60000);

  afterAll(async () => {
    if (pool) await pool.end();
    if (admin) {
      await admin.query(
        `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
      );
      await admin.end();
    }
  });

  it("is repeatable and creates no sample accounts or media", async () => {
    const db = createDb(pool);
    await initializeSystemRecords(db);
    const roles = await db.select({ count: count() }).from(schema.roles);
    const permissions = await db
      .select({ count: count() })
      .from(schema.permissions);
    expect(roles[0]!.count).toBeGreaterThan(0);
    expect(permissions[0]!.count).toBeGreaterThan(0);
    await db
      .insert(schema.systemSettings)
      .values({ key: "test.owner.setting", value: { preserved: true } });
    await initializeSystemRecords(db);
    expect(await db.select({ count: count() }).from(schema.roles)).toEqual(
      roles,
    );
    expect(
      await db.select({ count: count() }).from(schema.permissions),
    ).toEqual(permissions);
    expect(
      (
        await db.query.systemSettings.findFirst({
          where: eq(schema.systemSettings.key, "test.owner.setting"),
        })
      )?.value,
    ).toEqual({ preserved: true });
    for (const table of [
      schema.users,
      schema.books,
      schema.audiobooks,
      schema.albums,
      schema.movies,
      schema.tvShows,
    ]) {
      expect((await db.select({ count: count() }).from(table))[0]!.count).toBe(
        0,
      );
    }
  }, 60000);
});
