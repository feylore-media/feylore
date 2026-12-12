import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { ensureTestUser } from "./helpers/test-user.js";

const DATABASE_URL = testDatabaseUrl();

describe("Fonts authorization", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let adminCookie = "";
  let memberCookie = "";
  let storageRoot = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-fonts-auth-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    try {
      pool = createPool(DATABASE_URL);
      const db = createDb(pool);
      await migrate(db, { migrationsFolder: "./drizzle" });
      await seed(db);
    } catch {
      console.warn("PostgreSQL unavailable — skipping fonts auth tests.");
      return;
    }

    const built = await buildApp();
    app = built.app;
    pool = built.pool;

    const db2 = createDb(pool);

    const adminRole = await db2.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    await ensureTestUser(db2, "fontadmin@test.local", {
      username: "fontadmin",
      displayName: "Font Admin",
      roleId: adminRole?.id,
    });

    const memberRole = await db2.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });
    await ensureTestUser(db2, "fontmember@test.local", {
      username: "fontmember",
      displayName: "Font Member",
      roleId: memberRole?.id,
    });

    const adminLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin: "http://localhost:3000" },
      payload: { email: "fontadmin@test.local", password: "password123" },
    });
    adminCookie =
      (adminLogin.headers["set-cookie"] as string)?.split(";")[0] ?? "";

    const memberLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin: "http://localhost:3000" },
      payload: { email: "fontmember@test.local", password: "password123" },
    });
    memberCookie =
      (memberLogin.headers["set-cookie"] as string)?.split(";")[0] ?? "";
  });

  afterAll(async () => {
    // buildApp registers onClose → pool.end(); do not end the pool twice.
    if (app) await app.close();
    else if (pool) await pool.end();
    if (storageRoot)
      await fs
        .rm(storageRoot, { recursive: true, force: true })
        .catch(() => {});
  });

  it("requires auth for GET /api/v1/fonts", async () => {
    if (!app) return;
    const res = await app.inject({ method: "GET", url: "/api/v1/fonts" });
    expect(res.statusCode).toBe(401);
  });

  it("allows authenticated user to list fonts", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/fonts",
      headers: { cookie: memberCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toBeInstanceOf(Array);
  });

  it("requires FONTS_MANAGE for GET /api/v1/admin/fonts/policy", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/fonts/policy",
      headers: { cookie: memberCookie },
    });
    expect(res.statusCode).toBe(403);
  });

  it("admin can read font policy", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/fonts/policy",
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const policy = res.json().data;
    expect(policy).toHaveProperty("userUploadsEnabled");
    expect(policy).toHaveProperty("maxFileBytes");
  });

  it("admin can update font policy", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "PATCH",
      url: "/api/v1/admin/fonts/policy",
      headers: { cookie: adminCookie, origin: "http://localhost:3000" },
      payload: { userUploadsEnabled: true },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.userUploadsEnabled).toBe(true);
  });

  it("requires FONTS_MANAGE for admin font listing", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/fonts",
      headers: { cookie: memberCookie },
    });
    expect(res.statusCode).toBe(403);
  });

  it("admin can list fonts in admin view", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/fonts",
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toBeInstanceOf(Array);
  });
});
