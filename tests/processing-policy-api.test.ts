import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { createDefaultPolicy } from "../src/shared/processing-policy.js";

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://feylore:feylore@localhost:5432/feylore_test";

const dbAvailable = await (async () => {
  try {
    const pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await pool.end();
    return true;
  } catch {
    return false;
  }
})();

describe("Processing policy API", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let cookie = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-processing-api-"),
    );

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    pool = built.pool;

    const userId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "processing-api@test.local"));
    await db.insert(schema.users).values({
      id: userId,
      email: "processing-api@test.local",
      username: "processingapi",
      displayName: "Processing API User",
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userPreferences).values({ userId });

    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    if (adminRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId, roleId: adminRole.id });
    }

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "processing-api@test.local", password: "password123" },
    });
    expect(login.statusCode).toBe(200);
    cookie = login.headers["set-cookie"]?.toString() ?? "";
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it.skipIf(!dbAvailable)(
    "persists explicit EPUB retirement and validates its scope",
    async () => {
      expect(createDefaultPolicy("books").sourceRetirement).toBe("preserve");
      const patch = (moduleId: string, sourceRetirement: string) =>
        app.inject({
          method: "PATCH",
          url: "/api/v1/processing/policies/" + moduleId,
          headers: {
            cookie,
            origin: "http://localhost:5173",
            "content-type": "application/json",
          },
          payload: { sourceRetirement },
        });
      const enabled = await patch("books", "delete-after-publication");
      expect(enabled.statusCode).toBe(200);
      expect(enabled.json().data.sourceRetirement).toBe(
        "delete-after-publication",
      );
      expect(
        (await patch("music", "delete-after-publication")).statusCode,
      ).toBe(422);
      expect((await patch("books", "ambiguous")).statusCode).toBe(400);
      expect((await patch("books", "preserve")).statusCode).toBe(200);
    },
  );

  it.skipIf(!dbAvailable)("lists enabled processing modules", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/processing/modules",
      headers: { cookie, origin: "http://localhost:5173" },
    });
    expect(res.statusCode).toBe(200);
    const modules = res.json().data as Array<{
      moduleId: string;
      policy: { conversion: { enabled: boolean; target: string } };
    }>;
    expect(modules.some((m) => m.moduleId === "books")).toBe(true);
    const books = modules.find((m) => m.moduleId === "books");
    expect(books?.policy.conversion.enabled).toBe(false);
    expect(books?.policy.conversion.target).toBeNull();
  });

  it.skipIf(!dbAvailable)("registers format-compatible publication converters and rejects mismatched selections", async () => {
    const headers = { cookie, origin: "http://localhost:5173", "content-type": "application/json" };
    const capabilities = await app.inject({ method: "GET", url: "/api/v1/ingest/capabilities", headers });
    expect(capabilities.statusCode).toBe(200);
    const converters = capabilities.json().data.filter((entry: { operation: string }) => entry.operation === "publication-convert");
    expect(converters).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "feylore.convert.storyteller", formats: ["epub"], available: true }),
      expect.objectContaining({ id: "feylore.convert.foliate", formats: ["fb2", "mobi", "azw", "azw3"], available: true }),
    ]));
    const before = await app.inject({ method: "GET", url: "/api/v1/processing/policies", headers });
    const original = before.json().data.find((entry: { moduleId: string }) => entry.moduleId === "books").policy;
    try {
      const patch = (implementations: Record<string, string>) => app.inject({
        method: "PATCH", url: "/api/v1/processing/policies/books", headers,
        payload: { conversion: { enabled: true, target: "epub-3.3", implementations } },
      });
      expect((await patch({ mobi: "feylore.convert.storyteller" })).statusCode).toBe(422);
      expect((await patch({ mobi: "feylore.convert.foliate", epub: "feylore.convert.storyteller" })).statusCode).toBe(200);
      const preview = await app.inject({ method: "GET", url: "/api/v1/processing/effective?moduleId=books&filename=sample.mobi", headers });
      expect(preview.statusCode).toBe(200);
      expect(preview.json().data.policy.conversion.implementations.mobi).toBe("feylore.convert.foliate");
      expect(preview.json().data.inheritedResources.classes["publication-conversion"]).toBeGreaterThan(0);
    } finally {
      await app.inject({ method: "PATCH", url: "/api/v1/processing/policies/books", headers, payload: original });
    }
  });

  it.skipIf(!dbAvailable)("updates books readAlong policy", async () => {
    const patch = await app.inject({
      method: "PATCH",
      url: "/api/v1/processing/policies/books",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        readAlong: { enabled: true },
      },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().data.readAlong?.enabled).toBe(true);
  });

  it.skipIf(!dbAvailable)(
    "rejects readAlong for non-books modules",
    async () => {
      const patch = await app.inject({
        method: "PATCH",
        url: "/api/v1/processing/policies/movies",
        headers: {
          cookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          readAlong: { enabled: true },
        },
      });
      expect(patch.statusCode).toBe(422);
    },
  );

  it.skipIf(!dbAvailable)(
    "selects and previews a versioned ingestion profile without changing existing policy",
    async () => {
      const headers = {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      };
      const get = () =>
        app.inject({
          method: "GET",
          url: "/api/v1/processing/profiles",
          headers,
        });
      const prior = (await get()).json().data;
      const id = `administration-${Date.now()}`;
      try {
        const document = {
          ...prior,
          profiles: [
            ...prior.profiles,
            {
              id,
              version: 1,
              name: "Administration test",
              enabled: true,
              priority: 10000,
              formats: ["epub"],
              modules: ["books"],
              mountIds: [],
              overrides: { metadataProcessingEnabled: false },
            },
          ],
        };
        const unavailable = await app.inject({
          method: "PUT",
          url: "/api/v1/processing/profiles",
          headers,
          payload: {
            ...document,
            profiles: document.profiles.map((profile: { id: string }) =>
              profile.id === id
                ? {
                    ...profile,
                    overrides: {
                      conversion: {
                        enabled: true,
                        target: "epub-3.3",
                        implementations: { epub: "missing.converter" },
                      },
                    },
                  }
                : profile,
            ),
          },
        });
        expect(unavailable.statusCode).toBe(422);
        const saved = await app.inject({
          method: "PUT",
          url: "/api/v1/processing/profiles",
          headers,
          payload: document,
        });
        expect(saved.statusCode).toBe(200);
        expect(saved.json().data.revision).toBe(prior.revision + 1);
        const preview = await app.inject({
          method: "POST",
          url: "/api/v1/processing/effective/preview",
          headers,
          payload: { moduleId: "books", format: "epub", document },
        });
        expect(preview.statusCode).toBe(200);
        expect(preview.json().data.profile.id).toBe(id);
        expect(preview.json().data.policy.metadataProcessingEnabled).toBe(
          false,
        );
        const effective = await app.inject({
          method: "GET",
          url: "/api/v1/processing/effective?moduleId=books&filename=sample.epub",
          headers,
        });
        expect(effective.json().data.profile.id).toBe(id);
        const batchPreview = await app.inject({
          method: "POST",
          url: "/api/v1/processing/batch-preview",
          headers,
          payload: {
            moduleId: "books",
            format: "epub",
            override: { processing: { metadataProcessingEnabled: true } },
          },
        });
        expect(batchPreview.statusCode).toBe(200);
        expect(batchPreview.json().data.policy.metadataProcessingEnabled).toBe(
          true,
        );
        expect(batchPreview.json().data.sources).toContain(
          "authorized-batch-override",
        );
        expect(
          (
            await app.inject({
              method: "POST",
              url: "/api/v1/processing/batch-preview",
              payload: { moduleId: "books", format: "epub", override: {} },
            })
          ).statusCode,
        ).toBe(401);
        expect(
          (
            await app.inject({
              method: "PUT",
              url: "/api/v1/processing/profiles",
              headers,
              payload: document,
            })
          ).statusCode,
        ).toBe(422);
        expect(
          (
            await app.inject({
              method: "GET",
              url: "/api/v1/processing/profiles",
            })
          ).statusCode,
        ).toBe(401);
      } finally {
        const current = (await get()).json().data;
        await app.inject({
          method: "PUT",
          url: "/api/v1/processing/profiles",
          headers,
          payload: {
            ...current,
            profiles: current.profiles.filter(
              (profile: { id: string }) => profile.id !== id,
            ),
          },
        });
      }
    },
  );

  it.skipIf(!dbAvailable)(
    "validates live resource limits and applies a reviewed preset",
    async () => {
      const headers = {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      };
      const get = () =>
        app.inject({
          method: "GET",
          url: "/api/v1/admin/operations/resources",
          headers,
        });
      const before = (await get()).json().data;
      expect(
        (
          await app.inject({
            method: "GET",
            url: "/api/v1/admin/operations/resources",
          })
        ).statusCode,
      ).toBe(401);
      const bad = await app.inject({
        method: "PUT",
        url: "/api/v1/admin/operations/resources",
        headers,
        payload: { ...before, globalConcurrency: 0 },
      });
      expect(bad.statusCode).toBe(400);
      const preview = await app.inject({
        method: "POST",
        url: "/api/v1/admin/system/presets/low-resource/preview",
        headers,
        payload: {},
      });
      expect(preview.statusCode, JSON.stringify(preview.json())).toBe(200);
      expect(preview.json().data.resources.after.globalConcurrency).toBe(2);
      try {
        const applied = await app.inject({
          method: "POST",
          url: "/api/v1/admin/system/presets/low-resource/apply",
          headers,
          payload: { token: preview.json().data.token },
        });
        expect(applied.statusCode).toBe(200);
        expect((await get()).json().data.globalConcurrency).toBe(2);
        expect(
          (
            await app.inject({
              method: "POST",
              url: "/api/v1/admin/system/presets/low-resource/apply",
              headers,
              payload: { token: preview.json().data.token },
            })
          ).statusCode,
        ).toBe(422);
      } finally {
        const current = (await get()).json().data;
        await app.inject({
          method: "PUT",
          url: "/api/v1/admin/operations/resources",
          headers,
          payload: { ...before, revision: current.revision },
        });
      }
    },
  );

  it.skipIf(!dbAvailable)(
    "comics default has conversion disabled",
    async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/processing/policies",
        headers: { cookie, origin: "http://localhost:5173" },
      });
      expect(res.statusCode).toBe(200);
      const comics = res
        .json()
        .data.find((m: { moduleId: string }) => m.moduleId === "comics");
      if (comics) {
        expect(comics.policy.conversion.enabled).toBe(false);
        expect(comics.policy.conversion.target).toBeNull();
      } else {
        const defaults = createDefaultPolicy("comics");
        expect(defaults.conversion.enabled).toBe(false);
      }
    },
  );

  it.skipIf(!dbAvailable)("returns template preview for a module", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/processing/policies/books/preview",
      headers: { cookie, origin: "http://localhost:5173" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.title).toBeTruthy();
    expect(res.json().data.path).toBeTruthy();
  });
});
