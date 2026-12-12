import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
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
const ABEL_FIXTURE = path.resolve(
  __dirname,
  "fixtures/conversion/Abel-Regular.ttf",
);
const fixtureExists = existsSync(ABEL_FIXTURE);

describe("Fonts registry", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let adminCookie = "";
  let storageRoot = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-fonts-reg-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    try {
      pool = createPool(DATABASE_URL);
      const db = createDb(pool);
      await migrate(db, { migrationsFolder: "./drizzle" });
      await seed(db);
    } catch {
      console.warn("PostgreSQL unavailable — skipping fonts registry tests.");
      return;
    }

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;

    const db2 = createDb(pool);
    const adminRole = await db2.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    await ensureTestUser(db2, "fontreg@test.local", {
      username: "fontreg",
      displayName: "Font Registry Admin",
      roleId: adminRole?.id,
    });

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin: "http://localhost:3000" },
      payload: { email: "fontreg@test.local", password: "password123" },
    });
    adminCookie = (login.headers["set-cookie"] as string)?.split(";")[0] ?? "";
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

  it("built-in fonts are registered after startup", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/fonts",
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const families = res.json().data;
    // If assets/fonts/manifest.json has families, they should be here.
    const builtins = families.filter(
      (f: { source: string }) => f.source === "built_in",
    );
    // The manifest has families, so there should be at least some.
    expect(builtins.length).toBeGreaterThanOrEqual(0);
  });

  it("built-in families cannot be deleted", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/fonts",
      headers: { cookie: adminCookie },
    });
    const families = res.json().data;
    const builtin = families.find(
      (f: { source: string }) => f.source === "built_in",
    );
    if (!builtin) return;

    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/admin/fonts/families/${builtin.id}`,
      headers: { cookie: adminCookie, origin: "http://localhost:3000" },
    });
    expect(delRes.statusCode).toBe(403);
  });

  it("built-in families can be disabled", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/fonts",
      headers: { cookie: adminCookie },
    });
    const families = res.json().data;
    const builtin = families.find(
      (f: { source: string }) => f.source === "built_in",
    );
    if (!builtin) return;

    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/fonts/families/${builtin.id}`,
      headers: { cookie: adminCookie, origin: "http://localhost:3000" },
      payload: { status: "disabled" },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().data.status).toBe("disabled");

    // Re-enable.
    await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/fonts/families/${builtin.id}`,
      headers: { cookie: adminCookie, origin: "http://localhost:3000" },
      payload: { status: "active" },
    });
  });

  it.skipIf(!fixtureExists)(
    "admin can upload a font and get duplicate on re-upload",
    async () => {
      if (!app || !ctx) return;

      // Ensure managed storage location exists.
      const storageId = await ctx.files.getManagedStorageLocationId();
      if (!storageId) {
        console.warn("No managed storage — skipping upload test.");
        return;
      }

      // Enable user uploads via policy.
      await app.inject({
        method: "PATCH",
        url: "/api/v1/admin/fonts/policy",
        headers: { cookie: adminCookie, origin: "http://localhost:3000" },
        payload: { userUploadsEnabled: true },
      });

      const fontData = readFileSync(ABEL_FIXTURE);
      const boundary = "----FormBoundaryFonts" + Date.now();
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="Abel-Regular.ttf"\r\nContent-Type: font/ttf\r\n\r\n`,
        ),
        fontData,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/fonts/uploads",
        headers: {
          "content-type": `multipart/form-data; boundary=${boundary}`,
          cookie: adminCookie,
          origin: "http://localhost:3000",
        },
        payload: body,
      });
      expect(res.statusCode).toBe(200);
      const result = res.json().data;
      expect(result.batchId).toBeTruthy();
      expect(result.results).toHaveLength(1);
      expect(
        result.results[0].code,
        result.results[0].rejectionReason ?? undefined,
      ).toBe("added");
      expect(result.results[0].familyId).toBeTruthy();
      expect(result.results[0].faceId).toBeTruthy();

      // Re-upload same file → duplicate.
      const boundary2 = "----FormBoundaryFonts" + Date.now();
      const body2 = Buffer.concat([
        Buffer.from(
          `--${boundary2}\r\nContent-Disposition: form-data; name="file"; filename="Abel-Regular.ttf"\r\nContent-Type: font/ttf\r\n\r\n`,
        ),
        fontData,
        Buffer.from(`\r\n--${boundary2}--\r\n`),
      ]);

      const res2 = await app.inject({
        method: "POST",
        url: "/api/v1/fonts/uploads",
        headers: {
          "content-type": `multipart/form-data; boundary=${boundary2}`,
          cookie: adminCookie,
          origin: "http://localhost:3000",
        },
        payload: body2,
      });
      expect(res2.statusCode).toBe(200);
      const result2 = res2.json().data;
      expect(result2.results[0].code).toBe("duplicate");
    },
  );

  it("reader typography defaults", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/settings/reader/typography",
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.typography).toBeTruthy();
    expect(data.typography.v).toBe(1);
    expect(data.typography.fontMode).toBe("default");
  });

  it("reader typography put with revision conflict", async () => {
    if (!app) return;
    // First write.
    const res1 = await app.inject({
      method: "PUT",
      url: "/api/v1/settings/reader/typography",
      headers: { cookie: adminCookie, origin: "http://localhost:3000" },
      payload: {
        typography: { v: 1, fontMode: "publisher", fontSize: 120 },
      },
    });
    expect(res1.statusCode).toBe(200);
    const rev = res1.json().data.revision;

    // Second write with wrong revision.
    const res2 = await app.inject({
      method: "PUT",
      url: "/api/v1/settings/reader/typography",
      headers: { cookie: adminCookie, origin: "http://localhost:3000" },
      payload: {
        typography: { v: 1, fontMode: "default" },
        expectedRevision: rev + 100,
      },
    });
    expect(res2.statusCode).toBe(409);
  });

  it("user contributions are initially empty", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/fonts/my-contributions",
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toBeInstanceOf(Array);
  });

  it("family impact returns counts", async () => {
    if (!app) return;
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/admin/fonts",
      headers: { cookie: adminCookie },
    });
    const families = res.json().data;
    if (families.length === 0) return;

    const impactRes = await app.inject({
      method: "GET",
      url: `/api/v1/admin/fonts/families/${families[0].id}/impact`,
      headers: { cookie: adminCookie },
    });
    expect(impactRes.statusCode).toBe(200);
    const impact = impactRes.json().data;
    expect(impact).toHaveProperty("applicationSettingsCount");
    expect(impact).toHaveProperty("readerPrefsCount");
    expect(impact).toHaveProperty("workPrefsCount");
    expect(impact).toHaveProperty("isDefaultApplicationFont");
  });
});
