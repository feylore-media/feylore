import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import * as identityAllocation from "../src/server/modules/users/identity-allocation.js";
import { AuthService } from "../src/server/modules/auth/service.js";
import { AuthorizationService } from "../src/server/modules/authorization/service.js";
import { DeviceService } from "../src/server/modules/downloads/service.js";

const DATABASE_URL = testDatabaseUrl();

describe("First-run AuthService.setup & profile handle claims", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: ReturnType<typeof createPool>;
  let db: ReturnType<typeof createDb>;
  let storageRoot = "";

  async function resetUsersAndClaims() {
    await db.delete(schema.sessions);
    await db.delete(schema.profileHandleClaims);
    await db.delete(schema.userRoles);
    await db.delete(schema.userPreferences);
    await db.delete(schema.users);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-auth-setup-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    pool = createPool(DATABASE_URL);
    db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await resetUsersAndClaims();

    const built = await buildApp();
    app = built.app;
  });

  afterAll(async () => {
    await resetUsersAndClaims();
    await app?.close();
    await pool?.end();
    if (storageRoot) {
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  it("rolls back user creation atomically if handle claim persistence fails", async () => {
    await resetUsersAndClaims();

    const authz = new AuthorizationService(db);
    const devices = new DeviceService(db);
    const auth = new AuthService(
      db,
      "test-session-secret-min-16-chars",
      authz,
      devices,
    );

    const spy = vi
      .spyOn(identityAllocation, "persistProfileHandleClaim")
      .mockRejectedValueOnce(new Error("Simulated handle claim failure"));

    await expect(
      auth.setup({
        email: "rollback-admin@test.local",
        displayName: "Rollback Admin",
        password: "SetupPassword123!",
      }),
    ).rejects.toThrow("Simulated handle claim failure");

    spy.mockRestore();

    const users = await db.select().from(schema.users);
    const claims = await db.select().from(schema.profileHandleClaims);
    expect(users).toHaveLength(0);
    expect(claims).toHaveLength(0);

    const reqRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/setup-required",
    });
    expect(reqRes.statusCode).toBe(200);
    expect(reqRes.json().data.required).toBe(true);
  });

  it("creates initial admin, claims profile handle, and supports subsequent authentication", async () => {
    await resetUsersAndClaims();

    const beforeSetup = await app.inject({
      method: "GET",
      url: "/api/v1/auth/setup-required",
    });
    expect(beforeSetup.statusCode).toBe(200);
    expect(beforeSetup.json().data.required).toBe(true);

    const setupRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        email: "first-admin@test.local",
        displayName: "Allie Admin",
        password: "SetupPassword123!",
      },
    });
    expect(setupRes.statusCode).toBe(200);
    const createdUser = setupRes.json().data.user;
    expect(createdUser.email).toBe("first-admin@test.local");
    expect(createdUser.profileHandle).toBe("allie-admin");
    expect(createdUser.permissions).toContain("system.settings.write");

    const setupCookie = setupRes.headers["set-cookie"]?.toString() ?? "";
    expect(setupCookie).toContain("feylore_session=");

    // Verify profile_handle_claims row points to the created user
    const [claim] = await db
      .select()
      .from(schema.profileHandleClaims)
      .where(eq(schema.profileHandleClaims.handle, createdUser.profileHandle));
    expect(claim).toBeDefined();
    expect(claim?.claimantUserId).toBe(createdUser.id);
    expect(claim?.isActive).toBe(true);
    expect(claim?.retiredAt).toBeNull();

    // Setup is no longer required and second setup attempt is rejected
    const afterSetup = await app.inject({
      method: "GET",
      url: "/api/v1/auth/setup-required",
    });
    expect(afterSetup.json().data.required).toBe(false);

    const secondSetup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        email: "second-admin@test.local",
        displayName: "Second Admin",
        password: "SetupPassword123!",
      },
    });
    expect(secondSetup.statusCode).toBe(422);

    // Logout and verify subsequent login with the created admin credentials
    const logoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: {
        origin: "http://localhost:5173",
        cookie: setupCookie,
      },
    });
    expect(logoutRes.statusCode).toBe(200);

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        email: "first-admin@test.local",
        password: "SetupPassword123!",
      },
    });
    expect(loginRes.statusCode).toBe(200);
    expect(loginRes.json().data.user.id).toBe(createdUser.id);
    expect(loginRes.json().data.user.permissions).toContain(
      "system.settings.write",
    );
  });
});
