import { randomUUID } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { buildApp } from "../src/server/http/app.js";
import type { AppContext } from "../src/server/context.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return Number(sorted[Math.max(0, idx)]!.toFixed(2));
}

function shortId(): string {
  return randomUUID().replace(/-/g, "").slice(0, 6);
}

async function createUserAndCookie(
  app: Awaited<ReturnType<typeof buildApp>>["app"],
  ctx: AppContext,
  email: string,
  username: string,
) {
  const userId = randomUUID();
  await ctx.db.insert(schema.users).values({
    id: userId,
    email,
    displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
    discriminator: "7017",
    profileHandle: username,
    displayName: username,
    passwordHash: await hash("test-password-123"),
  });
  const memberRole = await ctx.db.query.roles.findFirst({
    where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
  });
  if (memberRole) {
    await ctx.db.insert(schema.userRoles).values({
      userId,
      roleId: memberRole.id,
    });
  }
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: {
      origin: "http://localhost:5173",
      "content-type": "application/json",
    },
    payload: { email, password: "test-password-123" },
  });
  const setCookie = login.headers["set-cookie"];
  const cookie = Array.isArray(setCookie)
    ? setCookie.map((c) => c.split(";")[0]).join("; ")
    : (String(setCookie ?? "").split(";")[0] ?? "");
  return { userId, username, cookie };
}

describe("Module 14 Wave 7 Final Acceptance", () => {
  const databaseUrl = testDatabaseUrl();
  let pool: ReturnType<typeof createPool>;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof buildApp>>["app"];

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    pool = createPool(databaseUrl);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "drizzle" });
    await seed(db);
    const built = await buildApp({ rateLimitMax: 2000 });
    app = built.app;
    ctx = built.ctx;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it("preserves detached manual-source representation progress alongside genuine fileless manual progress", async () => {
    const { userId } = await createUserAndCookie(
      app,
      ctx,
      `wave7-multirep-${randomUUID().slice(0, 6)}@test.local`,
      `w7m${randomUUID().slice(0, 6)}`,
    );
    const bookId = shortId();
    await ctx.db.insert(schema.books).values({
      id: bookId,
      slug: `multirep-${bookId}`,
      slugStatus: "canonical",
      title: "Multi-Rep Manual Book",
    });
    const rep1 = randomUUID();
    const rep2 = randomUUID();
    await ctx.db.insert(schema.representations).values([
      { id: rep1, format: "epub", domainModule: "books", status: "active" },
      { id: rep2, format: "pdf", domainModule: "books", status: "active" },
    ]);
    await ctx.db.insert(schema.libraryMemberships).values({
      userId,
      targetType: "book",
      targetId: bookId,
    });

    // Two digital representations whose progress was recorded with sourceType='manual'
    // PLUS one genuine fileless manual progress row
    await ctx.db.insert(schema.representationProgress).values([
      {
        id: randomUUID(),
        userId,
        workType: "book",
        workId: bookId,
        representationId: rep1,
        isFilelessManual: false,
        sourceType: "manual",
        locatorJson: {
          href: "#p10",
          type: "application/vnd.feylore.manual",
          locations: { totalProgression: 0.25 },
        },
        mappingQuality: "exact",
      },
      {
        id: randomUUID(),
        userId,
        workType: "book",
        workId: bookId,
        representationId: rep2,
        isFilelessManual: false,
        sourceType: "manual",
        locatorJson: {
          href: "#p20",
          type: "application/vnd.feylore.manual",
          locations: { totalProgression: 0.5 },
        },
        mappingQuality: "exact",
      },
      {
        id: randomUUID(),
        userId,
        workType: "book",
        workId: bookId,
        representationId: null,
        isFilelessManual: true,
        sourceType: "manual",
        locatorJson: {
          href: "urn:feylore:physical",
          type: "application/vnd.feylore.physical",
          locations: { totalProgression: 0.75 },
        },
        mappingQuality: "exact",
      },
    ]);

    // Delete both digital representations (triggers ON DELETE SET NULL)
    await ctx.db
      .delete(schema.representations)
      .where(eq(schema.representations.id, rep1));
    await ctx.db
      .delete(schema.representations)
      .where(eq(schema.representations.id, rep2));

    const remaining = await ctx.db
      .select()
      .from(schema.representationProgress)
      .where(
        and(
          eq(schema.representationProgress.userId, userId),
          eq(schema.representationProgress.workType, "book"),
          eq(schema.representationProgress.workId, bookId),
          isNull(schema.representationProgress.representationId),
        ),
      );
    expect(remaining).toHaveLength(3);
    expect(remaining.filter((r) => r.isFilelessManual)).toHaveLength(1);
    expect(remaining.filter((r) => !r.isFilelessManual)).toHaveLength(2);
  });

  it("supports cross-media HTTP progress/sessions/journal, OPDS Books progression, watch-party isolation, and post-revocation history", async () => {
    const { userId, username, cookie } = await createUserAndCookie(
      app,
      ctx,
      `wave7-cross-${randomUUID().slice(0, 6)}@test.local`,
      `w7c${randomUUID().slice(0, 6)}`,
    );
    const headers = {
      cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const bookId = shortId();
    const movieId = shortId();
    const repId = randomUUID();
    const expId = randomUUID();
    const manId = randomUUID();

    await ctx.db.insert(schema.books).values({
      id: bookId,
      slug: `w7-book-${bookId}`,
      slugStatus: "canonical",
      title: "Wave 7 Cross Book",
    });
    await ctx.db.insert(schema.movies).values({
      id: movieId,
      slug: `w7-movie-${movieId}`,
      slugStatus: "canonical",
      title: "Wave 7 Cross Movie",
    });
    await ctx.db.insert(schema.creativeWorkExpressions).values({
      id: expId,
      workType: "book",
      workId: bookId,
      label: "English",
    });
    await ctx.db.insert(schema.creativeWorkManifestations).values({
      id: manId,
      expressionId: expId,
      label: "Wave 7 EPUB Edition",
    });
    await ctx.db.insert(schema.representations).values({
      id: repId,
      manifestationId: manId,
      format: "epub",
      domainModule: "books",
      status: "active",
    });
    await ctx.db.insert(schema.libraryMemberships).values([
      { userId, targetType: "book", targetId: bookId },
      { userId, targetType: "movie", targetId: movieId },
    ]);

    // 1. Physical/fileless manual progress + GET /api/v1/progress
    const progPut = await app.inject({
      method: "PUT",
      url: "/api/v1/progress",
      headers,
      payload: {
        workType: "book",
        workId: bookId,
        mediaType: "books",
        sourceType: "manual",
        locator: {
          href: "urn:feylore:physical",
          type: "application/vnd.feylore.physical",
          locations: { totalProgression: 0.35, position: 105 },
        },
      },
    });
    expect(progPut.statusCode).toBe(200);

    const progGet = await app.inject({
      method: "GET",
      url: `/api/v1/progress?workType=book&workId=${bookId}`,
      headers: { cookie },
    });
    expect(progGet.statusCode).toBe(200);
    expect(progGet.json().data.record.status).toBe("in_progress");

    // 2. Manual movie session + GET /api/v1/sessions/summary
    const sessRes = await app.inject({
      method: "POST",
      url: "/api/v1/sessions/manual",
      headers,
      payload: {
        mediaType: "movies",
        workType: "movie",
        workId: movieId,
        startedAt: "2026-08-08T18:00:00.000Z",
        endedAt: "2026-08-08T19:45:00.000Z",
        activeDurationSeconds: 6300,
        completedDuringSession: true,
        workSnapshot: { title: "Wave 7 Cross Movie" },
      },
    });
    expect(sessRes.statusCode).toBe(201);

    const summaryRes = await app.inject({
      method: "GET",
      url: "/api/v1/sessions/summary?year=2026&month=8",
      headers: { cookie },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.json().data.monthSummary.totalActiveSeconds).toBe(6300);
    expect(summaryRes.json().data.monthSummary.completedCount).toBe(1);

    // 3. Journal entry + GET /api/v1/journal/entries search/filter
    const jRes = await app.inject({
      method: "POST",
      url: "/api/v1/journal/entries",
      headers,
      payload: {
        workType: "book",
        workId: bookId,
        kind: "quote",
        content: "A quote that survives access revocation.",
        visibility: "private",
        workSnapshot: { title: "Wave 7 Cross Book" },
      },
    });
    expect(jRes.statusCode).toBe(201);
    const entryId = jRes.json().data.id as string;

    const listJ = await app.inject({
      method: "GET",
      url: "/api/v1/journal/entries?kind=quote&search=revocation",
      headers: { cookie },
    });
    expect(listJ.statusCode).toBe(200);
    expect(listJ.json().data).toHaveLength(1);

    // 4. OPDS Books Progression round-trip
    const cred = await ctx.clientCredentials.createForUser(userId, username, {
      clientType: "opds",
      label: "Wave 7 OPDS Reader",
    });
    const basicAuth = `Basic ${Buffer.from(`${username}:${cred.appPassword}`).toString("base64")}`;
    const opdsPut = await app.inject({
      method: "PUT",
      url: `/api/opds/books/${bookId}/${repId}/progression`,
      headers: {
        authorization: basicAuth,
        "content-type": "application/vnd.readium.progression+json",
      },
      payload: {
        modified: "2026-08-09T12:00:00.000Z",
        device: { id: "reader-1", name: "Test Reader" },
        locator: {
          href: "chapter3.xhtml",
          type: "application/xhtml+xml",
          locations: { progression: 0.5, totalProgression: 0.45 },
        },
      },
    });
    expect(opdsPut.statusCode).toBe(200);
    const opdsGet = await app.inject({
      method: "GET",
      url: `/api/opds/books/${bookId}/${repId}/progression`,
      headers: { authorization: basicAuth },
    });
    expect(opdsGet.statusCode).toBe(200);
    expect(opdsGet.json().locator.href).toBe("chapter3.xhtml");

    // 5. Watch-party sync commands do NOT fabricate consumption_sessions
    const partyId = randomUUID();
    await ctx.db.insert(schema.playbackParties).values({
      id: partyId,
      hostUserId: userId,
      workSubjectType: "movie",
      workSubjectId: movieId,
      title: "Wave 7 Watch Party",
      mediaKind: "video",
      status: "active",
      playbackState: "playing",
      positionSeconds: 100,
      syncRevision: 1,
    });
    await ctx.db.insert(schema.playbackPartyParticipants).values({
      partyId,
      userId,
      role: "host",
    });
    const sessionsBeforeSync = await ctx.db
      .select()
      .from(schema.consumptionSessions)
      .where(
        and(
          eq(schema.consumptionSessions.userId, userId),
          eq(schema.consumptionSessions.workId, movieId),
        ),
      );
    expect(sessionsBeforeSync).toHaveLength(1);

    const syncPause = await app.inject({
      method: "POST",
      url: `/api/v1/playback/parties/${partyId}/control`,
      headers,
      payload: { action: "pause", expectedRevision: 1, positionSeconds: 150 },
    });
    expect(syncPause.statusCode).toBe(200);

    const sessionsAfterSync = await ctx.db
      .select()
      .from(schema.consumptionSessions)
      .where(
        and(
          eq(schema.consumptionSessions.userId, userId),
          eq(schema.consumptionSessions.workId, movieId),
        ),
      );
    expect(sessionsAfterSync).toHaveLength(1);

    // 6. Post-library-access-revocation personal history management
    await ctx.db
      .delete(schema.libraryMemberships)
      .where(
        and(
          eq(schema.libraryMemberships.userId, userId),
          eq(schema.libraryMemberships.targetId, bookId),
        ),
      );

    const newWriteBlocked = await app.inject({
      method: "POST",
      url: "/api/v1/journal/entries",
      headers,
      payload: {
        workType: "book",
        workId: bookId,
        kind: "note",
        content: "Should be denied without library access",
      },
    });
    expect(newWriteBlocked.statusCode).toBe(403);

    // Existing entry remains manageable by owner
    const patchExisting = await app.inject({
      method: "PATCH",
      url: `/api/v1/journal/entries/${entryId}`,
      headers,
      payload: { note: "Updated after access revocation" },
    });
    expect(patchExisting.statusCode).toBe(200);
  });

  it("enforces canonical audience policy on community quotes (private, followers, app, blocks, visibility changes)", async () => {
    const author = await createUserAndCookie(
      app,
      ctx,
      `q-author-${randomUUID().slice(0, 6)}@test.local`,
      `qa${randomUUID().slice(0, 6)}`,
    );
    const follower = await createUserAndCookie(
      app,
      ctx,
      `q-follower-${randomUUID().slice(0, 6)}@test.local`,
      `qf${randomUUID().slice(0, 6)}`,
    );
    const blocked = await createUserAndCookie(
      app,
      ctx,
      `q-blocked-${randomUUID().slice(0, 6)}@test.local`,
      `qb${randomUUID().slice(0, 6)}`,
    );
    const other = await createUserAndCookie(
      app,
      ctx,
      `q-other-${randomUUID().slice(0, 6)}@test.local`,
      `qo${randomUUID().slice(0, 6)}`,
    );

    const bookId = shortId();
    await ctx.db.insert(schema.books).values({
      id: bookId,
      slug: `quotes-book-${bookId}`,
      slugStatus: "canonical",
      title: "Community Quotes Book",
    });
    await ctx.db.insert(schema.libraryMemberships).values([
      { userId: author.userId, targetType: "book", targetId: bookId },
      { userId: follower.userId, targetType: "book", targetId: bookId },
      { userId: blocked.userId, targetType: "book", targetId: bookId },
      { userId: other.userId, targetType: "book", targetId: bookId },
    ]);

    await ctx.db.insert(schema.userFollows).values([
      { followerUserId: follower.userId, followedUserId: author.userId },
      { followerUserId: blocked.userId, followedUserId: author.userId },
    ]);
    await ctx.db.insert(schema.userBlocks).values({
      blockerUserId: author.userId,
      blockedUserId: blocked.userId,
    });

    const authorHeaders = {
      cookie: author.cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const createQuote = async (content: string, visibility: string) => {
      const r = await app.inject({
        method: "POST",
        url: "/api/v1/journal/entries",
        headers: authorHeaders,
        payload: {
          workType: "book",
          workId: bookId,
          kind: "quote",
          content,
          visibility,
        },
      });
      expect(r.statusCode).toBe(201);
      return (JSON.parse(r.body) as { data: { id: string } }).data.id;
    };

    await createQuote("Secret personal quote", "private");
    await createQuote("Followers-only quote", "followers");
    const appQuoteId = await createQuote("App-wide shared quote", "app");

    const fetchCommunity = async (cookie: string) => {
      const r = await app.inject({
        method: "GET",
        url: `/api/v1/works/book/${bookId}/community`,
        headers: { cookie },
      });
      expect(r.statusCode).toBe(200);
      return (
        JSON.parse(r.body) as {
          data: { quotes: Array<{ id: string; content: string }> };
        }
      ).data.quotes;
    };

    // Follower sees followers + app (2), never private
    const followerQuotes = await fetchCommunity(follower.cookie);
    expect(followerQuotes.map((q) => q.content)).toEqual(
      expect.arrayContaining(["Followers-only quote", "App-wide shared quote"]),
    );
    expect(followerQuotes).toHaveLength(2);

    // Non-follower sees only app (1)
    const otherQuotes = await fetchCommunity(other.cookie);
    expect(otherQuotes.map((q) => q.content)).toEqual([
      "App-wide shared quote",
    ]);

    // Blocked follower sees 0 quotes
    const blockedQuotes = await fetchCommunity(blocked.cookie);
    expect(blockedQuotes).toHaveLength(0);

    // Changing app quote to private immediately removes it from other & follower
    const patchVis = await app.inject({
      method: "PATCH",
      url: `/api/v1/journal/entries/${appQuoteId}`,
      headers: authorHeaders,
      payload: { visibility: "private" },
    });
    expect(patchVis.statusCode).toBe(200);

    expect(await fetchCommunity(other.cookie)).toHaveLength(0);
    const followerAfter = await fetchCommunity(follower.cookie);
    expect(followerAfter.map((q) => q.content)).toEqual([
      "Followers-only quote",
    ]);
  });

  it("records canonical sessions and stats for EPUB reading, audiobook listening, video playback, and positive individual watch-party playback", async () => {
    const { userId, cookie } = await createUserAndCookie(
      app,
      ctx,
      `media-sess-${randomUUID().slice(0, 6)}@test.local`,
      `ms${randomUUID().slice(0, 6)}`,
    );
    const headers = {
      cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const bookId = shortId();
    const abId = shortId();
    const movieId = shortId();
    const expId = randomUUID();
    const manId = randomUUID();
    const repEpub = randomUUID();
    const expAb = randomUUID();
    const manAb = randomUUID();
    const repAb = randomUUID();
    const expMov = randomUUID();
    const manMov = randomUUID();
    const repMov = randomUUID();

    await ctx.db.insert(schema.books).values({
      id: bookId,
      slug: `read-book-${bookId}`,
      slugStatus: "canonical",
      title: "Readable EPUB",
    });
    await ctx.db.insert(schema.audiobooks).values({
      id: abId,
      slug: `listen-ab-${abId}`,
      slugStatus: "canonical",
      title: "Listenable Audiobook",
    });
    await ctx.db.insert(schema.movies).values({
      id: movieId,
      slug: `watch-mov-${movieId}`,
      slugStatus: "canonical",
      title: "Watchable Movie",
    });
    await ctx.db.insert(schema.creativeWorkExpressions).values([
      { id: expId, workType: "book", workId: bookId, label: "EN" },
      { id: expAb, workType: "audiobook", workId: abId, label: "Audio" },
      { id: expMov, workType: "movie", workId: movieId, label: "Video" },
    ]);
    await ctx.db.insert(schema.creativeWorkManifestations).values([
      { id: manId, expressionId: expId, label: "EPUB" },
      { id: manAb, expressionId: expAb, label: "M4B" },
      { id: manMov, expressionId: expMov, label: "MP4" },
    ]);
    await ctx.db.insert(schema.representations).values([
      {
        id: repEpub,
        manifestationId: manId,
        format: "epub",
        domainModule: "books",
        status: "active",
      },
      {
        id: repAb,
        manifestationId: manAb,
        format: "m4b",
        domainModule: "audiobooks",
        status: "active",
      },
      {
        id: repMov,
        manifestationId: manMov,
        format: "mp4",
        domainModule: "movies",
        status: "active",
      },
    ]);
    await ctx.db.insert(schema.libraryMemberships).values([
      { userId, targetType: "book", targetId: bookId },
      { userId, targetType: "audiobook", targetId: abId },
      { userId, targetType: "movie", targetId: movieId },
    ]);

    // 1. EPUB reading activity (by read-only member without BOOKS_WRITE)
    const epubAct = await app.inject({
      method: "POST",
      url: `/api/v1/representations/${repEpub}/reading-activity`,
      headers,
      payload: {
        locator: {
          href: "ch1.xhtml",
          progression: 0.2,
          totalProgression: 0.2,
        },
        duration: 45,
        visibility: "active",
        clientId: "web-reader",
        idempotencyKey: `epub-${randomUUID()}`,
      },
    });
    expect(epubAct.statusCode).toBe(201);
    const { sessionId } = (
      JSON.parse(epubAct.body) as { data: { sessionId: string } }
    ).data;
    const epubEnd = await app.inject({
      method: "PATCH",
      url: `/api/v1/reading-sessions/${sessionId}`,
      headers,
      payload: {
        ended: true,
        endingLocator: {
          href: "ch1.xhtml",
          progression: 0.3,
          totalProgression: 0.3,
        },
      },
    });
    expect(epubEnd.statusCode).toBe(200);

    // 2. Audiobook listening via PUT /api/v1/playback/progress
    const abPlay = await app.inject({
      method: "PUT",
      url: "/api/v1/playback/progress",
      headers,
      payload: {
        subjectType: "audiobook",
        subjectId: abId,
        representationId: repAb,
        locator: {
          kind: "playback",
          positionSeconds: 45,
          durationSeconds: 600,
        },
      },
    });
    expect(abPlay.statusCode).toBe(200);

    // 3. Positive individual Watch-Party / Video playback via PUT /api/v1/playback/progress
    const movStart = await app.inject({
      method: "PUT",
      url: "/api/v1/playback/progress",
      headers,
      payload: {
        subjectType: "movie",
        subjectId: movieId,
        representationId: repMov,
        locator: {
          kind: "playback",
          positionSeconds: 10,
          durationSeconds: 3600,
        },
      },
    });
    expect(movStart.statusCode).toBe(200);
    const movAdvance = await app.inject({
      method: "PUT",
      url: "/api/v1/playback/progress",
      headers,
      payload: {
        subjectType: "movie",
        subjectId: movieId,
        representationId: repMov,
        locator: {
          kind: "playback",
          positionSeconds: 70,
          durationSeconds: 3600,
        },
      },
    });
    expect(movAdvance.statusCode).toBe(200);

    const sessions = await ctx.db
      .select()
      .from(schema.consumptionSessions)
      .where(eq(schema.consumptionSessions.userId, userId));
    expect(sessions.some((s) => s.mediaType === "books")).toBe(true);
    expect(
      sessions.some(
        (s) =>
          s.mediaType === "audiobooks" && (s.activeDurationSeconds ?? 0) >= 45,
      ),
    ).toBe(true);
    expect(
      sessions.some(
        (s) => s.mediaType === "movies" && (s.activeDurationSeconds ?? 0) >= 60,
      ),
    ).toBe(true);

    const stats = await ctx.stats.getForUser(
      userId,
      userId,
      "2000-01-01",
      "2100-12-31",
    );
    expect(stats.headline.readingSeconds).toBeGreaterThanOrEqual(60);
    expect(stats.media.some((m) => m.mediaType === "books")).toBe(true);
    expect(stats.media.some((m) => m.mediaType === "audiobooks")).toBe(true);
    expect(stats.media.some((m) => m.mediaType === "movies")).toBe(true);
  });

  it("meets < 200ms p95 interactive target on 10,000-session & 5,000-entry 5-year workload", async () => {
    const { userId, cookie } = await createUserAndCookie(
      app,
      ctx,
      `wave7-perf-${randomUUID().slice(0, 6)}@test.local`,
      `w7p${randomUUID().slice(0, 6)}`,
    );
    const headers = {
      cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const perfBookId = shortId();
    await ctx.db.insert(schema.books).values({
      id: perfBookId,
      slug: `perf-book-${perfBookId}`,
      slugStatus: "canonical",
      title: "Benchmark Book",
    });
    await ctx.db.insert(schema.libraryMemberships).values({
      userId,
      targetType: "book",
      targetId: perfBookId,
    });

    // Seed 10,000 sessions over 5 years + 5,000 journal entries in batches
    const baseMs = Date.parse("2022-01-01T10:00:00.000Z");
    const sessionBatch: Array<typeof schema.consumptionSessions.$inferInsert> =
      [];
    for (let i = 0; i < 10_000; i++) {
      const started = new Date(baseMs + i * 4 * 3600 * 1000);
      sessionBatch.push({
        id: randomUUID(),
        userId,
        mediaType: i % 3 === 0 ? "audiobooks" : "books",
        workType: i % 3 === 0 ? "audiobook" : "book",
        workId: perfBookId,
        status: "ended",
        startedAt: started,
        endedAt: new Date(started.getTime() + 1800 * 1000),
        elapsedSeconds: 1800,
        activeDurationSeconds: 1800,
        intervalPrecision: "aggregate_only",
        sourceType: i % 2 === 0 ? "feylore" : "kosync",
        sourceApp: i % 2 === 0 ? "Web" : "KOReader",
        provenance: "observed",
      });
    }
    for (let i = 0; i < sessionBatch.length; i += 1000) {
      await ctx.db
        .insert(schema.consumptionSessions)
        .values(sessionBatch.slice(i, i + 1000));
    }

    const entryBatch: Array<typeof schema.journalEntries.$inferInsert> = [];
    for (let i = 0; i < 5_000; i++) {
      entryBatch.push({
        id: randomUUID(),
        userId,
        subjectType: "book",
        subjectId: perfBookId,
        kind: i % 2 === 0 ? "note" : "quote",
        content: `Benchmark journal entry #${i}`,
        visibility: "private",
        sourceType: "feylore",
      });
    }
    for (let i = 0; i < entryBatch.length; i += 1000) {
      await ctx.db
        .insert(schema.journalEntries)
        .values(entryBatch.slice(i, i + 1000));
    }

    async function bench(
      label: string,
      fn: (idx: number) => Promise<number>,
      runs = 20,
      concurrency = 4,
    ) {
      const timings: number[] = [];
      for (let i = 0; i < runs; i += concurrency) {
        const batch = Array.from(
          { length: Math.min(concurrency, runs - i) },
          (_, j) => i + j,
        );
        const results = await Promise.all(
          batch.map(async (idx) => {
            const t0 = performance.now();
            const status = await fn(idx);
            expect(status).toBeLessThan(400);
            return performance.now() - t0;
          }),
        );
        timings.push(...results);
      }
      timings.sort((a, b) => a - b);
      const p50 = percentile(timings, 50);
      const p95 = percentile(timings, 95);
      const p99 = percentile(timings, 99);
      console.log(
        `BENCHMARK ${label} (10k sessions, 5k journal, c=${concurrency}, n=${runs}): p50=${p50}ms p95=${p95}ms p99=${p99}ms`,
      );
      expect(p95).toBeLessThan(200);
    }

    await bench("GET /api/v1/sessions?limit=50", async () => {
      const r = await app.inject({
        method: "GET",
        url: "/api/v1/sessions?limit=50",
        headers: { cookie },
      });
      return r.statusCode;
    });

    await bench("GET /api/v1/sessions/summary?year=2026&month=6", async () => {
      const r = await app.inject({
        method: "GET",
        url: "/api/v1/sessions/summary?year=2026&month=6",
        headers: { cookie },
      });
      return r.statusCode;
    });

    await bench("GET /api/v1/journal/entries?limit=40", async () => {
      const r = await app.inject({
        method: "GET",
        url: "/api/v1/journal/entries?limit=40",
        headers: { cookie },
      });
      return r.statusCode;
    });

    await bench("PUT /api/v1/progress", async (idx) => {
      const r = await app.inject({
        method: "PUT",
        url: "/api/v1/progress",
        headers,
        payload: {
          workType: "book",
          workId: perfBookId,
          mediaType: "books",
          sourceType: "manual",
          locator: {
            href: "urn:feylore:physical",
            type: "application/vnd.feylore.physical",
            locations: { totalProgression: Math.min(0.99, 0.1 + idx * 0.02) },
          },
        },
      });
      return r.statusCode;
    });

    await bench("GET /api/v1/journal/entries (work detail)", async () => {
      const r = await app.inject({
        method: "GET",
        url: `/api/v1/journal/entries?workType=book&workId=${perfBookId}&limit=40`,
        headers: { cookie },
      });
      return r.statusCode;
    });

    await bench(
      "GET /api/v1/works/:type/:id/community (work detail)",
      async () => {
        const r = await app.inject({
          method: "GET",
          url: `/api/v1/works/book/${perfBookId}/community?limit=20`,
          headers: { cookie },
        });
        return r.statusCode;
      },
    );

    await bench("PATCH /api/v1/sessions/:id (correction)", async (idx) => {
      const targetId = sessionBatch[idx % sessionBatch.length]!.id;
      const r = await app.inject({
        method: "PATCH",
        url: `/api/v1/sessions/${targetId}`,
        headers,
        payload: {
          activeDurationSeconds: 960 + idx * 5,
          notes: `Corrected bench #${idx}`,
        },
      });
      return r.statusCode;
    });
  }, 120_000);
});
