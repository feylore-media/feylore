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
import {
  buildFfmetadataContent,
  mapTimelinePositionToM4b,
  runAudiobookM4bJob,
  setM4bFfmpegRunnerForTest,
} from "../src/server/modules/audiobooks/m4b-operations.js";
import { JOB_TYPES } from "../src/server/modules/jobs/types.js";

const DATABASE_URL = testDatabaseUrl();

describe("Audiobooks M4B conversion, reversible write-back, recovery, and ownership parity", () => {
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
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-ab-m4b-"));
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
      .where(eq(schema.users.email, "ab-m4b@test.local"));
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "ab-m4b-other@test.local"));

    await db.insert(schema.users).values([
      {
        id: userId,
        email: "ab-m4b@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2011",
        profileHandle: "abm4b",
        displayName: "AB M4B",
        passwordHash: await hash("password123"),
      },
      {
        id: otherUserId,
        email: "ab-m4b-other@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2012",
        profileHandle: "abm4bother",
        displayName: "AB M4B Other",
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
      name: "M4B Test Storage",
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
      payload: { email: "ab-m4b@test.local", password: "password123" },
    });
    cookie = loginA.headers["set-cookie"]?.toString() ?? "";

    const loginB = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "ab-m4b-other@test.local", password: "password123" },
    });
    otherCookie = loginB.headers["set-cookie"]?.toString() ?? "";
  }, 60000);

  afterAll(async () => {
    setM4bFfmpegRunnerForTest(null);
    await pool?.end();
    await fs.rm(storageRoot, { recursive: true, force: true });
  });

  it("validates FFMETADATA1 escaping and exact vs missing timeline conversion", () => {
    const meta = buildFfmetadataContent({
      title: "Book; One=Two",
      authors: ["Author A"],
      narrators: ["Narrator B"],
      chapters: [
        { title: "Prologue", startSeconds: 0, endSeconds: 30 },
        { title: "Ch #1", startSeconds: 30, endSeconds: 120 },
      ],
    });
    expect(meta).toContain(";FFMETADATA1");
    expect(meta).toContain("title=Book\\; One\\=Two");
    expect(meta).toContain("START=30000");
    expect(meta).toContain("END=120000");

    expect(
      mapTimelinePositionToM4b([100, 200, 150], {
        trackIndex: 1,
        positionSeconds: 45,
      }),
    ).toEqual({ positionSeconds: 145, totalDurationSeconds: 450 });

    // Missing track duration must return null (no approximate fabrication)
    expect(
      mapTimelinePositionToM4b([100, undefined, 150], {
        trackIndex: 1,
        positionSeconds: 45,
      }),
    ).toBeNull();
  });

  it("packages multi-file audiobook to M4B, preserves source playback/progress, supports reversible write-back/restore, handles failure injection, and exports M4B", async () => {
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
        title: "Chronicle of Glass",
        authors: ["Author One"],
        narrators: ["Narrator One"],
      },
    });
    const ab = create.json().data;
    const expression = await db.query.creativeWorkExpressions.findFirst({
      where: eq(schema.creativeWorkExpressions.workId, ab.id),
    });
    const manifestation = await db.query.creativeWorkManifestations.findFirst({
      where: eq(schema.creativeWorkManifestations.expressionId, expression!.id),
    });
    const sourceRepId = generateId();
    await db.insert(schema.representations).values({
      id: sourceRepId,
      manifestationId: manifestation!.id,
      format: "mp3",
      domainModule: "audiobooks",
    });

    const track1Id = generateId();
    const track2Id = generateId();
    await fs.writeFile(path.join(storageRoot, "t1.mp3"), Buffer.from("mp3-1"));
    await fs.writeFile(path.join(storageRoot, "t2.mp3"), Buffer.from("mp3-2"));
    await db.insert(schema.files).values([
      {
        id: track1Id,
        storageLocationId: storageId,
        relativePath: "t1.mp3",
        size: 5,
        mediaType: "audio/mpeg",
      },
      {
        id: track2Id,
        storageLocationId: storageId,
        relativePath: "t2.mp3",
        size: 5,
        mediaType: "audio/mpeg",
      },
    ]);
    await db.insert(schema.representationFiles).values([
      {
        representationId: sourceRepId,
        fileId: track1Id,
        role: "content",
        sortOrder: 0,
      },
      {
        representationId: sourceRepId,
        fileId: track2Id,
        role: "content",
        sortOrder: 1,
      },
    ]);
    await db.insert(schema.fileTechnicalMetadata).values([
      {
        id: generateId(),
        fileId: track1Id,
        extractor: "test",
        payload: { durationSeconds: 100 },
      },
      {
        id: generateId(),
        fileId: track2Id,
        extractor: "test",
        payload: { durationSeconds: 200 },
      },
    ]);

    // Save progress on track 2 at 25s (cumulative 125s / 300s)
    await app.inject({
      method: "PUT",
      url: "/api/v1/playback/progress",
      headers,
      payload: {
        subjectType: "audiobook",
        subjectId: ab.id,
        representationId: sourceRepId,
        locator: {
          kind: "playback",
          trackIndex: 1,
          positionSeconds: 25,
          durationSeconds: 200,
        },
      },
    });

    // Queue conversion job & verify source playback remains immediately available
    const queueRes = await app.inject({
      method: "POST",
      url: `/api/v1/audiobooks/${ab.slug}/representations/${sourceRepId}/m4b/convert`,
      headers: { cookie, origin: "http://localhost:5173" },
    });
    expect(queueRes.statusCode).toBe(202);

    const statusDuringQueue = await app.inject({
      method: "GET",
      url: `/api/v1/audiobooks/${ab.slug}/representations/${sourceRepId}/m4b`,
      headers: { cookie },
    });
    expect(statusDuringQueue.statusCode, statusDuringQueue.body).toBe(200);
    expect(statusDuringQueue.json().data.sourcePlayable).toBe(true);

    const manifestDuringQueue = await app.inject({
      method: "GET",
      url: `/api/v1/representations/${sourceRepId}/playback`,
      headers: { cookie },
    });
    expect(manifestDuringQueue.statusCode).toBe(200);
    expect(manifestDuringQueue.json().data.sources).toHaveLength(2);

    // 1. Failure injection: ffmpeg fails mid-conversion; source remains 100% intact
    setM4bFfmpegRunnerForTest(async () => {
      throw new Error("simulated_ffmpeg_crash");
    });
    await expect(
      runAudiobookM4bJob(
        ctx,
        {
          userId,
          audiobookId: ab.id,
          representationId: sourceRepId,
          targetFormat: "m4b",
          audiobookAction: "convert",
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow("simulated_ffmpeg_crash");

    const sourceFilesAfterCrash =
      await ctx.representations.listFilesForRepresentation(sourceRepId);
    expect(sourceFilesAfterCrash).toHaveLength(2);

    // 2. Successful conversion
    let capturedMetadata = "";
    setM4bFfmpegRunnerForTest(async (input) => {
      capturedMetadata = await fs.readFile(input.metadataFile, "utf8");
      await fs.writeFile(input.outputFile, Buffer.from("M4B-V1-BYTES"));
    });
    const converted = (await runAudiobookM4bJob(
      ctx,
      {
        userId,
        audiobookId: ab.id,
        representationId: sourceRepId,
        targetFormat: "m4b",
        audiobookAction: "convert",
      },
      new AbortController().signal,
    )) as { newRepresentationId: string; fileId: string };

    expect(capturedMetadata).toContain("Part 1");
    expect(capturedMetadata).toContain("Part 2");
    expect(converted.newRepresentationId).not.toBe(sourceRepId);

    // Verify exact timeline conversion on new M4B representation
    const m4bProgress = await ctx.readingProgress.getProgress(
      userId,
      converted.newRepresentationId,
    );
    expect(m4bProgress?.locator.position).toBe(125);
    // Original source progress remains untouched
    const sourceProgress = await ctx.playback.getPlaybackProgress(
      userId,
      "audiobook",
      ab.id,
    );
    expect(sourceProgress?.locator).toMatchObject({
      trackIndex: 1,
      positionSeconds: 25,
    });

    // 3. Reversible chapter/metadata write-back on M4B representation
    setM4bFfmpegRunnerForTest(async (input) => {
      capturedMetadata = await fs.readFile(input.metadataFile, "utf8");
      await fs.writeFile(input.outputFile, Buffer.from("M4B-V2-EDITED"));
    });
    const written = (await runAudiobookM4bJob(
      ctx,
      {
        userId,
        audiobookId: ab.id,
        representationId: converted.newRepresentationId,
        targetFormat: "m4b",
        audiobookAction: "write",
        writeInput: {
          title: "Chronicle of Glass (Edited)",
          chapters: [
            { title: "Opening", startSeconds: 0, endSeconds: 150 },
            { title: "Finale", startSeconds: 150, endSeconds: 300 },
          ],
        },
      },
      new AbortController().signal,
    )) as { fileId: string };
    expect(written.fileId).not.toBe(converted.fileId);
    expect(capturedMetadata).toContain("Opening");
    expect(capturedMetadata).toContain("Finale");

    // Progress on M4B representation survives write-back
    const m4bProgressAfterWrite = await ctx.readingProgress.getProgress(
      userId,
      converted.newRepresentationId,
    );
    expect(m4bProgressAfterWrite?.locator.position).toBe(125);

    // 4. M4B export (authorized vs unauthorized)
    const exportOk = await app.inject({
      method: "GET",
      url: `/api/v1/audiobooks/${ab.slug}/representations/${converted.newRepresentationId}/export.m4b`,
      headers: { cookie },
    });
    expect(exportOk.statusCode).toBe(200);
    expect(exportOk.rawPayload.toString()).toBe("M4B-V2-EDITED");

    const exportForbidden = await app.inject({
      method: "GET",
      url: `/api/v1/audiobooks/${ab.slug}/representations/${converted.newRepresentationId}/export.m4b`,
      headers: { cookie: otherCookie },
    });
    expect(exportForbidden.statusCode).toBe(403);

    // 5. Restore V1 snapshot atomically
    const statusBeforeRestore = await app.inject({
      method: "GET",
      url: `/api/v1/audiobooks/${ab.slug}/representations/${converted.newRepresentationId}/m4b`,
      headers: { cookie },
    });
    const snapshots = statusBeforeRestore.json().data.snapshots;
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    const v1Snap = snapshots[0];

    await runAudiobookM4bJob(
      ctx,
      {
        userId,
        audiobookId: ab.id,
        representationId: converted.newRepresentationId,
        targetFormat: "m4b",
        audiobookAction: "restore",
        snapshotId: v1Snap.id,
      },
      new AbortController().signal,
    );

    const exportRestored = await app.inject({
      method: "GET",
      url: `/api/v1/audiobooks/${ab.slug}/representations/${converted.newRepresentationId}/export.m4b`,
      headers: { cookie },
    });
    expect(exportRestored.statusCode).toBe(200);
    expect(exportRestored.rawPayload.toString()).toBe("M4B-V1-BYTES");
  });

  it("supports Audiobook editions, physical holdings, copies, and loans parity with Books", async () => {
    const headers = {
      cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/audiobooks",
      headers,
      payload: { title: "CD Box Set Audiobook" },
    });
    const ab = create.json().data;

    const editionRes = await app.inject({
      method: "POST",
      url: `/api/v1/audiobooks/${ab.slug}/editions`,
      headers,
      payload: { label: "Collector Audio CD Edition" },
    });
    expect(editionRes.statusCode).toBe(201);
    const editionId = editionRes.json().data.id;

    const holdingRes = await app.inject({
      method: "POST",
      url: `/api/v1/audiobooks/${ab.slug}/physical-holding`,
      headers,
      payload: {
        manifestationId: editionId,
        format: "Audio CD",
        location: "Shelf A2",
      },
    });
    expect(holdingRes.statusCode).toBe(201);

    const copiesRes = await app.inject({
      method: "GET",
      url: `/api/v1/audiobooks/${ab.slug}/physical-copies`,
      headers: { cookie },
    });
    expect(copiesRes.statusCode).toBe(200);
    expect(copiesRes.json().data).toHaveLength(1);
    const copyId = copiesRes.json().data[0].id;

    const loanRes = await app.inject({
      method: "POST",
      url: `/api/v1/books/physical-copies/${copyId}/lend`,
      headers,
      payload: { borrowerName: "Sam" },
    });
    expect(loanRes.statusCode).toBe(201);

    const returnRes = await app.inject({
      method: "POST",
      url: `/api/v1/books/physical-copies/${copyId}/return`,
      headers: { cookie, origin: "http://localhost:5173" },
    });
    expect(returnRes.statusCode).toBe(200);
    void JOB_TYPES;
  });
});
