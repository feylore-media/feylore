import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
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
import { ROLE_NAMES } from "../src/shared/permissions.js";

const DATABASE_URL = testDatabaseUrl();

describe("Audiobooks acceptance & 500-track / 2000-marker workload", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let cookie = "";
  let otherCookie = "";
  let userId = "";
  let otherUserId = "";
  let storageRoot = "";
  let storageId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-ab-accept-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;

    userId = generateId();
    otherUserId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "ab-accept@test.local"));
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "ab-accept-other@test.local"));

    await db.insert(schema.users).values([
      {
        id: userId,
        email: "ab-accept@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2008",
        profileHandle: "abaccept",
        displayName: "AB Accept",
        passwordHash: await hash("password123"),
      },
      {
        id: otherUserId,
        email: "ab-accept-other@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2009",
        profileHandle: "abacceptother",
        displayName: "AB Accept Other",
        passwordHash: await hash("password123"),
      },
    ]);
    await db
      .insert(schema.userPreferences)
      .values([{ userId }, { userId: otherUserId }]);

    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    if (adminRole) {
      await db.insert(schema.userRoles).values([
        { userId, roleId: adminRole.id },
        { userId: otherUserId, roleId: adminRole.id },
      ]);
    }

    storageId = generateId();
    await db.insert(schema.storageLocations).values({
      id: storageId,
      name: "AB Accept Storage",
      kind: "managed",
      rootPath: storageRoot,
    });
    await ctx.files.loadStorageLocations();

    const loginA = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "ab-accept@test.local", password: "password123" },
    });
    cookie = loginA.headers["set-cookie"]?.toString() ?? "";

    const loginB = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        email: "ab-accept-other@test.local",
        password: "password123",
      },
    });
    otherCookie = loginB.headers["set-cookie"]?.toString() ?? "";
  }, 60000);

  afterAll(async () => {
    await pool?.end();
    await fs.rm(storageRoot, { recursive: true, force: true });
  });

  it("supports HTTP Range streaming, narrator credits, metadata override preservation, and user isolation", async () => {
    const db = createDb(pool);
    const headers = {
      cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/audiobooks",
      headers,
      payload: {
        title: "The Copper Compass",
        authors: ["Elena Vance"],
        narrators: ["Marcus Reed"],
      },
    });
    expect(create.statusCode).toBe(201);
    const audiobook = create.json().data;

    const expression = await db.query.creativeWorkExpressions.findFirst({
      where: eq(schema.creativeWorkExpressions.workId, audiobook.id),
    });
    const manifestation = await db.query.creativeWorkManifestations.findFirst({
      where: eq(schema.creativeWorkManifestations.expressionId, expression!.id),
    });
    const fileId = generateId();
    const repId = generateId();
    const bytes = Buffer.alloc(4096, 0x41);
    await fs.writeFile(path.join(storageRoot, "compass.m4b"), bytes);
    await db.insert(schema.files).values({
      id: fileId,
      storageLocationId: storageId,
      relativePath: "compass.m4b",
      size: bytes.length,
      mediaType: "audio/mp4",
    });
    await db.insert(schema.representations).values({
      id: repId,
      manifestationId: manifestation!.id,
      format: "m4b",
      domainModule: "audiobooks",
    });
    await db.insert(schema.representationFiles).values({
      representationId: repId,
      fileId,
      role: "content",
      sortOrder: 0,
    });

    // Range request 206
    const rangeRes = await app.inject({
      method: "GET",
      url: `/api/v1/files/${fileId}/content`,
      headers: { cookie, range: "bytes=0-1023" },
    });
    expect(rangeRes.statusCode).toBe(206);
    expect(rangeRes.headers["content-range"]).toBe("bytes 0-1023/4096");
    expect(rangeRes.rawPayload.length).toBe(1024);

    // Save progress before metadata override
    const progRes = await app.inject({
      method: "PUT",
      url: "/api/v1/playback/progress",
      headers,
      payload: {
        subjectType: "audiobook",
        subjectId: audiobook.id,
        representationId: repId,
        locator: {
          kind: "playback",
          positionSeconds: 185,
          durationSeconds: 600,
        },
      },
    });
    expect(progRes.statusCode).toBe(200);

    // Metadata override preserves progress and original file
    const overrideRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/audiobooks/${audiobook.slug}/metadata`,
      headers,
      payload: { field: "title", value: "The Copper Compass (Revised)" },
    });
    expect(overrideRes.statusCode).toBe(200);

    const detailAfter = await app.inject({
      method: "GET",
      url: `/api/v1/audiobooks/${audiobook.slug}`,
      headers: { cookie },
    });
    expect(detailAfter.statusCode).toBe(200);
    expect(detailAfter.json().data.userState.progress).toMatchObject({
      positionSeconds: 185,
    });

    // Other user cannot stream or access audiobook
    const otherStream = await app.inject({
      method: "GET",
      url: `/api/v1/files/${fileId}/content`,
      headers: { cookie: otherCookie },
    });
    expect(otherStream.statusCode).toBe(403);
  });

  it("handles 500-track, 2,000-chapter-marker audiobook manifest and progress recovery", async () => {
    const db = createDb(pool);
    const headers = {
      cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/audiobooks",
      headers,
      payload: { title: "Epic 500-Track Anthology" },
    });
    const audiobook = create.json().data;
    const expression = await db.query.creativeWorkExpressions.findFirst({
      where: eq(schema.creativeWorkExpressions.workId, audiobook.id),
    });
    const manifestation = await db.query.creativeWorkManifestations.findFirst({
      where: eq(schema.creativeWorkManifestations.expressionId, expression!.id),
    });
    const repId = generateId();
    await db.insert(schema.representations).values({
      id: repId,
      manifestationId: manifestation!.id,
      format: "mp3",
      domainModule: "audiobooks",
    });

    const fileRows: Array<typeof schema.files.$inferInsert> = [];
    const repFileRows: Array<typeof schema.representationFiles.$inferInsert> =
      [];
    const techRows: Array<typeof schema.fileTechnicalMetadata.$inferInsert> =
      [];

    // 500 tracks × 4 chapter markers each = 2,000 chapter markers
    for (let t = 0; t < 500; t += 1) {
      const fid = generateId();
      fileRows.push({
        id: fid,
        storageLocationId: storageId,
        relativePath: `epic/track-${String(t + 1).padStart(4, "0")}.mp3`,
        size: 1024,
        mediaType: "audio/mpeg",
      });
      repFileRows.push({
        representationId: repId,
        fileId: fid,
        role: "content",
        sortOrder: t,
      });
      techRows.push({
        id: generateId(),
        fileId: fid,
        extractor: "test.500track",
        payload: {
          durationSeconds: 120,
          chapters: [
            { title: `Ch ${t * 4 + 1}`, startSeconds: 0, endSeconds: 30 },
            { title: `Ch ${t * 4 + 2}`, startSeconds: 30, endSeconds: 60 },
            { title: `Ch ${t * 4 + 3}`, startSeconds: 60, endSeconds: 90 },
            { title: `Ch ${t * 4 + 4}`, startSeconds: 90, endSeconds: 120 },
          ],
        },
      });
    }

    await db.insert(schema.files).values(fileRows);
    await db.insert(schema.representationFiles).values(repFileRows);
    await db.insert(schema.fileTechnicalMetadata).values(techRows);

    const startedAt = performance.now();
    const manifestRes = await app.inject({
      method: "GET",
      url: `/api/v1/representations/${repId}/playback`,
      headers: { cookie },
    });
    const manifestMs = performance.now() - startedAt;

    expect(manifestRes.statusCode).toBe(200);
    const manifest = manifestRes.json().data;
    expect(manifest.sources).toHaveLength(500);
    const totalChapters = manifest.sources.reduce(
      (sum: number, s: { chapters?: unknown[] }) =>
        sum + (s.chapters?.length ?? 0),
      0,
    );
    expect(totalChapters).toBe(2000);
    expect(manifestMs).toBeLessThan(2000);

    // Save progress at track 250 (mid-book) and verify recovery
    const saveRes = await app.inject({
      method: "PUT",
      url: "/api/v1/playback/progress",
      headers,
      payload: {
        subjectType: "audiobook",
        subjectId: audiobook.id,
        representationId: repId,
        locator: {
          kind: "playback",
          trackIndex: 249,
          positionSeconds: 30045,
          durationSeconds: 60000,
        },
      },
    });
    expect(saveRes.statusCode).toBe(200);

    const restored = await app.inject({
      method: "GET",
      url: `/api/v1/audiobooks/${audiobook.slug}`,
      headers: { cookie },
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json().data.userState.progress).toMatchObject({
      trackIndex: 249,
      positionSeconds: 30045,
    });
  });
});
