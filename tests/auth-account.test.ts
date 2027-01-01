import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash, verify } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";

const DATABASE_URL = testDatabaseUrl();

describe("Auth account API", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let cookie = "";
  let userId = "";
  let loginUser: { permissions: unknown } | undefined;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-auth-account-"),
    );

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    userId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "account@test.local"));
    await db.insert(schema.users).values({
      id: userId,
      email: "account@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2015",
      profileHandle: "accountuser",
      displayName: "Account User",
      passwordHash: await hash("password123"),
      locale: "en",
    });
    await db.insert(schema.userPreferences).values({ userId });

    const built = await buildApp();
    app = built.app;
    pool = built.pool;

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "account@test.local", password: "password123" },
    });
    cookie = login.headers["set-cookie"]?.toString() ?? "";
    loginUser = login.json().data.user;
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("returns permissions as an API array after login", () => {
    expect(Array.isArray(loginUser?.permissions)).toBe(true);
  });

  it("updates profile via PATCH /auth/me", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/v1/auth/me",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        displayName: "  Renamed User  ",
        locale: "en-GB",
        bio: "Updated bio",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().data.user.permissions)).toBe(true);
    expect(res.json().data.user.displayName).toBe("Renamed User");
    expect(res.json().data.user.locale).toBe("en-GB");
    expect(res.json().data.profile.bio).toBe("Updated bio");

    const persisted = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me/profile",
      headers: { cookie },
    });
    expect(persisted.statusCode).toBe(200);
    expect(persisted.json().data.displayName).toBe("Renamed User");
    expect(persisted.json().data.bio).toBe("Updated bio");
  });

  it("rejects a blank display name without changing the saved profile", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/v1/auth/me",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { displayName: "   " },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");

    const persisted = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me/profile",
      headers: { cookie },
    });
    expect(persisted.json().data.displayName).toBe("Renamed User");
  });

  it("changes password via POST /auth/password", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        currentPassword: "password123",
        newPassword: "newpassword456",
      },
    });
    expect(res.statusCode).toBe(200);

    const db = createDb(pool);
    const user = await db.query.users.findFirst({
      where: eq(schema.users.id, userId),
    });
    expect(await verify(user!.passwordHash!, "newpassword456")).toBe(true);
  });

  it("rejects wrong current password", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        currentPassword: "wrong-password",
        newPassword: "anotherpassword",
      },
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 401 for nonexistent email (no account enumeration) and accepts case-insensitive login", async () => {
    const unknown = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "does-not-exist@test.local", password: "password123" },
    });
    expect(unknown.statusCode).toBe(401);

    const upper = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "ACCOUNT@TEST.LOCAL", password: "newpassword456" },
    });
    expect(upper.statusCode).toBe(200);
  });

  it("rejects arbitrary foreign avatarFileId on PATCH /auth/me (IDOR guard)", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/api/v1/auth/me",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { avatarFileId: generateId() },
    });
    expect(res.statusCode).toBe(403);
  });

  it("rejects non-admin access to admin auth diagnostics and module toggles (negative authz)", async () => {
    const db = createDb(pool);
    const memberId = generateId();
    await db.insert(schema.users).values({
      id: memberId,
      email: "member@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2016",
      profileHandle: "memberuser",
      displayName: "Member User",
      passwordHash: await hash("memberpass123"),
      locale: "en",
    });
    await db.insert(schema.userPreferences).values({ userId: memberId });

    const memberLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "member@test.local", password: "memberpass123" },
    });
    expect(memberLogin.statusCode).toBe(200);
    const memberCookie = memberLogin.headers["set-cookie"]?.toString() ?? "";

    const adminAuthRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system/auth",
      headers: { cookie: memberCookie },
    });
    expect(adminAuthRes.statusCode).toBe(403);

    const moduleBypassRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/modules",
      headers: {
        cookie: memberCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { enabled: ["books", "ttrpg"] },
    });
    expect(moduleBypassRes.statusCode).toBe(403);

    const ownerAuthRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system/auth",
      headers: { cookie },
    });
    expect(ownerAuthRes.statusCode).toBe(200);
  });

  it("keeps playback settings independent from reader progress sync and supports nullable language", async () => {
    const readerPatch = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/reader",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { progressSyncEnabled: false },
    });
    expect(readerPatch.statusCode).toBe(200);

    const playbackPatch = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/playback",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        progressSyncEnabled: true,
        defaultSpokenSpeed: 1.5,
        autoplayNextEpisode: false,
        captionsEnabledByDefault: true,
        preferredCaptionLanguage: "en",
      },
    });
    expect(playbackPatch.statusCode).toBe(200);
    expect(playbackPatch.json().data).toMatchObject({
      progressSyncEnabled: true,
      defaultSpokenSpeed: 1.5,
      autoplayNextEpisode: false,
      captionsEnabledByDefault: true,
      preferredCaptionLanguage: "en",
    });

    const readerCheck = await app.inject({
      method: "GET",
      url: "/api/v1/settings/reader",
      headers: { cookie },
    });
    expect(readerCheck.json().data.progressSyncEnabled).toBe(false);

    const langFollow = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/language",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { locale: null },
    });
    expect(langFollow.statusCode).toBe(200);
    expect(langFollow.json().data.locale).toBeNull();
    expect(langFollow.json().data.effectiveLocale).toBe(
      langFollow.json().data.instanceDefaultLocale,
    );
  });

  it("blocks direct API bypass to disabled TTRPG module by default", async () => {
    const db = createDb(pool);
    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, "member"),
    });
    if (memberRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId, roleId: memberRole.id })
        .onConflictDoNothing();
    }
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/ttrpg/publications",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("MODULE_DISABLED");
  });
});
