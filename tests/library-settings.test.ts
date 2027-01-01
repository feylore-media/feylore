import { testDatabaseUrl } from "./helpers/test-database.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq, inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { buildApp } from "../src/server/http/app.js";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { generateId } from "../src/server/security/crypto.js";
import { seed } from "../src/server/db/seed.js";

describe("Library View settings API", () => {
  const databaseUrl = testDatabaseUrl();
  if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");

  let app!: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool!: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db!: ReturnType<typeof createDb>;
  const userIds: string[] = [];
  const emailA = `library-settings-a-${generateId()}@test.local`;
  const emailB = `library-settings-b-${generateId()}@test.local`;
  let cookieA = "";
  let cookieB = "";

  async function createLogin(email: string) {
    const userId = generateId();
    userIds.push(userId);
    await db.insert(schema.users).values({
      id: userId,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2047",
      profileHandle: `user-${userIds.length}-${userId.slice(-8)}`,
      displayName: "Library Settings User",
      passwordHash: await hash("password123"),
    });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin: "http://localhost:5173" },
      payload: { email, password: "password123" },
    });
    expect(login.statusCode).toBe(200);
    return login.headers["set-cookie"]?.toString() ?? "";
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    const setupPool = createPool(databaseUrl);
    const setupDb = createDb(setupPool);
    await migrate(setupDb, { migrationsFolder: "./drizzle" });
    await seed(setupDb);
    await setupPool.end();

    const built = await buildApp();
    app = built.app;
    pool = built.pool;
    db = createDb(pool);
    cookieA = await createLogin(emailA);
    cookieB = await createLogin(emailB);
  }, 60000);

  afterAll(async () => {
    if (userIds.length > 0) {
      await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    }
    if (app) await app.close();
    else if (pool) await pool.end();
  });

  it("returns independent defaults and applies partial updates per user", async () => {
    const defaultsA = await app.inject({
      method: "GET",
      url: "/api/v1/settings/library",
      headers: { cookie: cookieA },
    });
    const defaultsB = await app.inject({
      method: "GET",
      url: "/api/v1/settings/library",
      headers: { cookie: cookieB },
    });
    expect(defaultsA.json().data).toEqual({
      physicalMediaManagementEnabled: false,
      defaultMediaAvailability: "accessible-digital",
      libraryLayout: "grid",
      librarySort: "title",
    });
    expect(defaultsB.json().data).toEqual(defaultsA.json().data);

    const layoutUpdate = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/library",
      headers: { cookie: cookieA },
      payload: { libraryLayout: "list" },
    });
    expect(layoutUpdate.statusCode).toBe(200);
    expect(layoutUpdate.json().data).toMatchObject({
      libraryLayout: "list",
      defaultMediaAvailability: "accessible-digital",
      physicalMediaManagementEnabled: false,
    });

    const availabilityUpdate = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/library",
      headers: { cookie: cookieA },
      payload: { defaultMediaAvailability: "physical-only" },
    });
    expect(availabilityUpdate.json().data).toMatchObject({
      libraryLayout: "list",
      defaultMediaAvailability: "physical-only",
    });
    const unchangedB = await app.inject({
      method: "GET",
      url: "/api/v1/settings/library",
      headers: { cookie: cookieB },
    });
    expect(unchangedB.json().data).toEqual(defaultsB.json().data);
  });

  it("rejects incompatible availability values without changing saved preferences", async () => {
    const invalid = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/library",
      headers: { cookie: cookieA },
      payload: { defaultMediaAvailability: "blu-ray-only" },
    });
    expect(invalid.statusCode).toBe(400);

    const current = await app.inject({
      method: "GET",
      url: "/api/v1/settings/library",
      headers: { cookie: cookieA },
    });
    expect(current.json().data.defaultMediaAvailability).toBe("physical-only");
  });

  it("preserves unrelated JSON settings and merges concurrent updates", async () => {
    await db
      .insert(schema.userPreferences)
      .values({
        userId: userIds[0]!,
        settingsJson: { unrelatedSetting: "keep", nestedUserValue: { key: 7 } },
      })
      .onConflictDoUpdate({
        target: schema.userPreferences.userId,
        set: {
          settingsJson: {
            unrelatedSetting: "keep",
            nestedUserValue: { key: 7 },
          },
        },
      });

    const [library, appearance] = await Promise.all([
      app.inject({
        method: "PATCH",
        url: "/api/v1/settings/library",
        headers: { cookie: cookieA },
        payload: {
          physicalMediaManagementEnabled: true,
          defaultMediaAvailability: "all",
        },
      }),
      app.inject({
        method: "PATCH",
        url: "/api/v1/settings/appearance",
        headers: { cookie: cookieA },
        payload: { animationPreference: "reduced" },
      }),
    ]);
    expect(library.statusCode).toBe(200);
    expect(appearance.statusCode).toBe(200);

    const preferences = await db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userIds[0]!),
    });
    expect(preferences?.settingsJson).toMatchObject({
      unrelatedSetting: "keep",
      nestedUserValue: { key: 7 },
      physicalMediaManagementEnabled: true,
      defaultMediaAvailability: "all",
      animationPreference: "reduced",
    });

    const newSession = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin: "http://localhost:5173" },
      payload: {
        email: emailA,
        password: "password123",
      },
    });
    expect(newSession.statusCode).toBe(200);
    const persisted = await app.inject({
      method: "GET",
      url: "/api/v1/settings/library",
      headers: { cookie: newSession.headers["set-cookie"]?.toString() ?? "" },
    });
    expect(persisted.json().data).toMatchObject({
      physicalMediaManagementEnabled: true,
      defaultMediaAvailability: "all",
    });
  });

  it("falls back on an incompatible saved availability without erasing it", async () => {
    const preference = await db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userIds[0]!),
    });
    await db
      .update(schema.userPreferences)
      .set({
        settingsJson: {
          ...preference?.settingsJson,
          defaultMediaAvailability: "legacy-value",
        },
      })
      .where(eq(schema.userPreferences.userId, userIds[0]!));

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/settings/library",
      headers: { cookie: cookieA },
    });
    expect(response.json().data.defaultMediaAvailability).toBe(
      "accessible-digital",
    );
    const retained = await db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userIds[0]!),
    });
    expect(retained?.settingsJson?.defaultMediaAvailability).toBe(
      "legacy-value",
    );
  });
});
