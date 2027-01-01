import { testDatabaseUrl } from "./helpers/test-database.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import pg from "pg";
import { createDb, createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
import { initializeDemoData } from "../src/server/db/demo-seed.js";
import * as schema from "../src/server/db/schema.js";

const databaseUrl = testDatabaseUrl();

describe("demo initialization", () => {
  const name = `feylore_demo_test_${randomBytes(6).toString("hex")}`;
  let admin: pg.Client;
  let pool: pg.Pool;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    admin = new pg.Client({ connectionString: url.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    url.pathname = `/${name}`;
    pool = createPool(url.toString());
    await applyStartupMigrations(pool);
  }, 60000);

  afterAll(async () => {
    if (pool) {
      await pool.end().catch(() => {});
    }
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    }
  });

  it("waits for setup, respects disabled modules, and never recreates deleted data", async () => {
    const db = createDb(pool);
    await initializeDemoData(db);
    expect(await db.select().from(schema.books)).toHaveLength(0);
    expect(await db.select().from(schema.users)).toHaveLength(0);

    const userId = randomUUID();
    await db.insert(schema.users).values({
      id: userId,
      email: "owner@example.test",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2028",
      profileHandle: "owner",
      displayName: "Owner",
    });
    await db.insert(schema.systemSettings).values([
      { key: "modules.enabled", value: { enabled: ["books"] } },
      { key: "feature_modules.enabled", value: { enabled: ["achievements"] } },
    ]);
    await Promise.all([
      initializeDemoData(db, userId),
      initializeDemoData(db, userId),
    ]);
    const books = await db.select().from(schema.books);
    expect(books).toHaveLength(3);
    expect(await db.select().from(schema.albums)).toHaveLength(0);
    expect(await db.select().from(schema.movies)).toHaveLength(0);
    expect(await db.select().from(schema.challenges)).toHaveLength(0);
    expect(await db.select().from(schema.userReviews)).toHaveLength(1);
    expect(await db.select().from(schema.shelves)).toHaveLength(1);
    expect(
      (await db.select({ count: count() }).from(schema.files))[0]!.count,
    ).toBe(0);
    await db.delete(schema.books).where(eq(schema.books.id, books[0]!.id));
    await initializeDemoData(db, userId);
    expect(await db.select().from(schema.books)).toHaveLength(2);
    expect(await db.select().from(schema.users)).toHaveLength(1);
  }, 60000);

  it("creates representative metadata for enabled modules without file records", async () => {
    const allName = `${name}_all`;
    await admin.query(`CREATE DATABASE "${allName}"`);
    const url = new URL(databaseUrl!);
    url.pathname = `/${allName}`;
    const allPool = createPool(url.toString());
    try {
      await applyStartupMigrations(allPool);
      const db = createDb(allPool);
      const userId = randomUUID();
      await db.insert(schema.users).values({
        id: userId,
        email: "demo@example.test",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2029",
        profileHandle: "demoowner",
        displayName: "Owner",
      });
      await initializeDemoData(db, userId);
      expect(await db.select().from(schema.books)).toHaveLength(3);
      expect(await db.select().from(schema.audiobooks)).toHaveLength(1);
      expect(await db.select().from(schema.podcastShows)).toHaveLength(1);
      expect(await db.select().from(schema.albums)).toHaveLength(1);
      expect(await db.select().from(schema.movies)).toHaveLength(1);
      expect(await db.select().from(schema.tvShows)).toHaveLength(1);
      expect(await db.select().from(schema.challenges)).toHaveLength(1);
      expect(await db.select().from(schema.files)).toHaveLength(0);
      expect(await db.select().from(schema.representations)).toHaveLength(0);
    } finally {
      await allPool.end();
      await admin.query(`DROP DATABASE IF EXISTS "${allName}" WITH (FORCE)`);
    }
  }, 60000);
});
