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
import { runDownloadPrepare } from "../src/server/modules/downloads/prepare.js";
import { generateUniqueAudiobookId } from "../src/server/modules/audiobooks/identity.js";
import { generateUniquePodcastShowId } from "../src/server/modules/podcasts/identity.js";

const DATABASE_URL = testDatabaseUrl();

describe("download audio auth", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let storageRoot = "";
  let userId = "";
  let userCookie = "";
  let strangerCookie = "";
  let audiobookRepId = "";
  let podcastRepId = "";
  let audiobookFileId = "";
  let podcastFileId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-download-audio-auth-"),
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
    await ctx.jobs.start();

    userId = generateId();
    const userEmail = `dl-audio-${generateId()}@test.local`;
    const userName = `dlaudio-${generateId()}`;
    await db.insert(schema.users).values({
      id: userId,
      email: userEmail,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2030",
      profileHandle: userName,
      displayName: "DL Audio",
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userPreferences).values({ userId });
    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });
    if (memberRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId, roleId: memberRole.id });
    }
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: userEmail, password: "password123" },
    });
    expect(login.statusCode).toBe(200);
    userCookie = login.headers["set-cookie"]?.toString().split(";")[0] ?? "";

    const strangerId = generateId();
    const strangerEmail = `dl-audio-stranger-${generateId()}@test.local`;
    await db.insert(schema.users).values({
      id: strangerId,
      email: strangerEmail,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2031",
      profileHandle: `dlaudiostranger-${generateId()}`,
      displayName: "DL Audio Stranger",
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userPreferences).values({ userId: strangerId });
    if (memberRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId: strangerId, roleId: memberRole.id });
    }
    const strangerLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        email: strangerEmail,
        password: "password123",
      },
    });
    expect(strangerLogin.statusCode).toBe(200);
    strangerCookie =
      strangerLogin.headers["set-cookie"]?.toString().split(";")[0] ?? "";

    const storageId = generateId();
    audiobookFileId = generateId();
    podcastFileId = generateId();
    audiobookRepId = generateId();
    podcastRepId = generateId();
    const audiobookWorkId = await generateUniqueAudiobookId(db);
    const podcastShowId = await generateUniquePodcastShowId(db);
    const podcastEpisodeId = generateId();
    const abExpressionId = generateId();
    const abManifestationId = generateId();
    const pcExpressionId = generateId();
    const pcManifestationId = generateId();

    await db.insert(schema.storageLocations).values({
      id: storageId,
      name: "DL Audio Storage",
      kind: "managed",
      rootPath: process.env.STORAGE_ROOT!,
    });
    await ctx.files.loadStorageLocations();
    await fs.writeFile(
      path.join(process.env.STORAGE_ROOT!, "audiobook.mp3"),
      "audio",
    );
    await fs.writeFile(
      path.join(process.env.STORAGE_ROOT!, "podcast.mp3"),
      Buffer.alloc(2048, 0xff),
    );
    const second = generateId();
    await fs.writeFile(path.join(storageRoot, "part2.mp3"), "other");
    await db.insert(schema.files).values([
      {
        id: second,
        storageLocationId: storageId,
        relativePath: "part2.mp3",
        size: 5,
        mediaType: "audio/mpeg",
      },
      {
        id: audiobookFileId,
        storageLocationId: storageId,
        relativePath: "audiobook.mp3",
        size: 5,
        mediaType: "audio/mpeg",
      },
      {
        id: podcastFileId,
        storageLocationId: storageId,
        relativePath: "podcast.mp3",
        size: 2048,
        mediaType: "audio/mpeg",
      },
    ]);
    await db.insert(schema.audiobooks).values({
      id: audiobookWorkId,
      slug: `dl-audiobook-${generateId()}`,
      slugStatus: "canonical",
      title: "DL Audiobook",
    });
    await db.insert(schema.libraryMemberships).values({
      userId,
      targetType: "audiobook",
      targetId: audiobookWorkId,
    });
    await db.insert(schema.creativeWorkExpressions).values([
      {
        id: abExpressionId,
        workType: "audiobook",
        workId: audiobookWorkId,
      },
      {
        id: pcExpressionId,
        workType: "podcast_episode",
        workId: podcastEpisodeId,
      },
    ]);
    await db.insert(schema.creativeWorkManifestations).values([
      { id: abManifestationId, expressionId: abExpressionId },
      { id: pcManifestationId, expressionId: pcExpressionId },
    ]);
    await db.insert(schema.representations).values([
      {
        id: audiobookRepId,
        manifestationId: abManifestationId,
        format: "audio",
        domainModule: "audiobooks",
      },
      {
        id: podcastRepId,
        manifestationId: pcManifestationId,
        format: "audio",
        domainModule: "podcasts",
      },
    ]);
    await db.insert(schema.representationFiles).values([
      {
        representationId: audiobookRepId,
        fileId: second,
        role: "content",
        sortOrder: 1,
      },
      {
        representationId: audiobookRepId,
        fileId: audiobookFileId,
        role: "content",
      },
      {
        representationId: podcastRepId,
        fileId: podcastFileId,
        role: "content",
      },
    ]);
    await db.insert(schema.podcastShows).values({
      id: podcastShowId,
      slug: `dl-show-${generateId()}`,
      slugStatus: "canonical",
      title: "DL Show",
    });
    await db.insert(schema.podcastEpisodes).values({
      id: podcastEpisodeId,
      showId: podcastShowId,
      slug: "dl-episode",
      title: "DL Episode",
      guid: "dl-guid",
      prepareStatus: "ready",
      representationId: podcastRepId,
    });
  }, 60000);

  afterAll(async () => {
    if (ctx) await ctx.jobs.stop();
    if (pool) await pool.end();
    if (storageRoot) {
      const relative = path.relative(os.tmpdir(), storageRoot);
      if (
        path.dirname(relative) !== "." ||
        !path.basename(relative).startsWith("feylore-download-audio-auth-")
      ) {
        throw new Error("Unexpected download audio auth test directory");
      }
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  async function runPrepare(representationId: string, fileId: string) {
    const downloadId = generateId();
    const feyloreJobId = generateId();
    await ctx.db.insert(schema.downloads).values({
      id: downloadId,
      userId,
      fileId,
      status: "queued",
    });
    await ctx.db.insert(schema.jobRuns).values({
      id: feyloreJobId,
      type: "download.prepare",
      taskKey: downloadId,
      status: "queued",
      payload: { downloadId, fileId, userId, representationId },
    });

    await runDownloadPrepare(
      ctx.jobs,
      ctx.downloads,
      ctx.files,
      ctx.representations,
      ctx.epubPublication,
      ctx.playback,
      { downloadId, fileId, userId, representationId, feyloreJobId },
    );
    return ctx.downloads.getById(downloadId, userId);
  }

  it("allows audiobook download prepare with library membership", async () => {
    const d = await runPrepare(audiobookRepId, audiobookFileId);
    expect(d.status).toBe("in_progress");
    expect(d.bytesTotal).toBe(10);
    expect(d.preparePayload?.urls).toEqual([
      `/api/v1/representations/${audiobookRepId}/playback`,
      `/api/v1/files/${audiobookFileId}/content`,
      expect.stringMatching(/^\/api\/v1\/files\/[^/]+\/content$/),
    ]);
  });

  it("allows podcast download prepare without library membership", async () => {
    const d = await runPrepare(podcastRepId, podcastFileId);
    expect(d.status).toBe("in_progress");
    expect(d.preparePayload?.urls).toContain(
      `/api/v1/files/${podcastFileId}/content`,
    );
  });

  it("refuses downloads and progress from a tab signed into another account", async () => {
    const headers = {
      cookie: userCookie,
      "x-feylore-expected-user-id": generateId(),
      origin: "http://localhost:5173",
    };
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/downloads",
      headers,
      payload: { fileId: audiobookFileId, representationId: audiobookRepId },
    });
    expect(res.statusCode).toBe(409);
    for (const path of [
      "downloads",
      "playback/progress?subjectType=audiobook&subjectId=book",
      "settings/playback",
      "representations/" + audiobookRepId + "/playback",
    ]) {
      expect(
        (await app.inject({ method: "GET", url: "/api/v1/" + path, headers }))
          .statusCode,
      ).toBe(409);
    }
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/v1/playback/progress",
          headers,
          payload: {},
        })
      ).statusCode,
    ).toBe(409);
  });
  it("authorizes protected file GET, HEAD, and byte-range requests", async () => {
    const url = `/api/v1/files/${audiobookFileId}/content`;
    const get = await app.inject({
      method: "GET",
      url,
      headers: { cookie: userCookie },
    });
    expect(get.statusCode).toBe(200);
    expect(get.rawPayload).toEqual(Buffer.from("audio"));

    const head = await app.inject({
      method: "HEAD",
      url,
      headers: { cookie: userCookie },
    });
    expect(head.statusCode).toBe(200);
    expect(head.headers["content-length"]).toBe("5");

    const range = await app.inject({
      method: "GET",
      url,
      headers: { cookie: userCookie, range: "bytes=1-3" },
    });
    expect(range.statusCode).toBe(206);
    expect(range.headers["content-range"]).toBe("bytes 1-3/5");
    expect(range.rawPayload).toEqual(Buffer.from("udi"));

    for (const method of ["GET", "HEAD"] as const) {
      const denied = await app.inject({
        method,
        url,
        headers: { cookie: strangerCookie },
      });
      expect(denied.statusCode).toBe(403);
    }
    const deniedRange = await app.inject({
      method: "GET",
      url,
      headers: { cookie: strangerCookie, range: "bytes=1-3" },
    });
    expect(deniedRange.statusCode).toBe(403);
  });
});
