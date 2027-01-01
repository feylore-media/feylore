import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDb,
  createPool,
  type Database,
} from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { ContentAudiencePolicyService } from "../src/server/modules/audience/policy.js";
import { ConsumptionProgressService } from "../src/server/modules/consumption-progress/service.js";
import {
  ConsumptionSessionService,
  computeOverlapSafeDuration,
} from "../src/server/modules/consumption-sessions/service.js";
import { JournalService } from "../src/server/modules/journal/service.js";
import { ProgressSyncEngine } from "../src/server/modules/progress-sync/engine.js";
import { UserReviewService } from "../src/server/modules/ratings/user-reviews-service.js";
import { registerCanonicalJournalRoutes } from "../src/server/http/journal-canonical-routes.js";
import { registerKosyncRoutes } from "../src/server/http/kosync-routes.js";
import { ClientAppCredentialsService } from "../src/server/modules/music/client-credentials.js";
import { epubLocator, temporalLocator } from "../src/shared/locator/index.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

describe("Module 14 Wave 5 — Canonical Progress, Sessions, Journal, Audience & Auth Acceptance", () => {
  let pool: ReturnType<typeof createPool>;
  let db: Database;

  const ownerId = randomUUID();
  const followerId = randomUUID();
  const blockedId = randomUUID();
  const outsiderId = randomUUID();
  const bookId = `bk${randomUUID().slice(0, 4)}`;
  const audioId = `au${randomUUID().slice(0, 4)}`;
  const movieId = `mv${randomUUID().slice(0, 4)}`;
  const repEpub = randomUUID();
  const repAudio = randomUUID();

  beforeAll(async () => {
    pool = createPool(testDatabaseUrl());
    db = createDb(pool);

    await db.insert(schema.users).values([
      {
        id: ownerId,
        email: `m14-owner-${ownerId.slice(0, 6)}@test.local`,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2042",
        profileHandle: `m14_owner_${ownerId.slice(0, 6)}`,
        displayName: "M14 Owner",
        passwordHash: "hash",
      },
      {
        id: followerId,
        email: `m14-follower-${followerId.slice(0, 6)}@test.local`,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2043",
        profileHandle: `m14_follower_${followerId.slice(0, 6)}`,
        displayName: "M14 Follower",
        passwordHash: "hash",
      },
      {
        id: blockedId,
        email: `m14-blocked-${blockedId.slice(0, 6)}@test.local`,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2044",
        profileHandle: `m14_blocked_${blockedId.slice(0, 6)}`,
        displayName: "M14 Blocked",
        passwordHash: "hash",
      },
      {
        id: outsiderId,
        email: `m14-outsider-${outsiderId.slice(0, 6)}@test.local`,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2045",
        profileHandle: `m14_outsider_${outsiderId.slice(0, 6)}`,
        displayName: "M14 Outsider",
        passwordHash: "hash",
      },
    ]);

    await db.insert(schema.userFollows).values({
      followerUserId: followerId,
      followedUserId: ownerId,
    });
    await db.insert(schema.userBlocks).values({
      blockerUserId: ownerId,
      blockedUserId: blockedId,
    });
    await db.insert(schema.representations).values([
      { id: repEpub, format: "epub", domainModule: "books", status: "active" },
      {
        id: repAudio,
        format: "m4b",
        domainModule: "audiobooks",
        status: "active",
      },
    ]);
    await db.insert(schema.libraryMemberships).values([
      { userId: ownerId, targetType: "book", targetId: bookId },
      { userId: ownerId, targetType: "audiobook", targetId: audioId },
      { userId: followerId, targetType: "book", targetId: bookId },
    ]);
    await db.insert(schema.creativeWorkRelationships).values([
      {
        id: randomUUID(),
        sourceType: "audiobook",
        sourceId: audioId,
        targetType: "book",
        targetId: bookId,
        relationshipType: "audio_narration_of",
        contentEquivalence: "unabridged_same_text",
      },
      {
        id: randomUUID(),
        sourceType: "movie",
        sourceId: movieId,
        targetType: "book",
        targetId: bookId,
        relationshipType: "adapted_from",
        contentEquivalence: "adaptation",
      },
    ]);
  });

  afterAll(async () => {
    await db.delete(schema.users).where(eq(schema.users.id, ownerId));
    await db.delete(schema.users).where(eq(schema.users.id, followerId));
    await db.delete(schema.users).where(eq(schema.users.id, blockedId));
    await db.delete(schema.users).where(eq(schema.users.id, outsiderId));
    await db
      .delete(schema.representations)
      .where(eq(schema.representations.id, repEpub));
    await db
      .delete(schema.representations)
      .where(eq(schema.representations.id, repAudio));
    await pool.end();
  });

  it("unifies mixed EPUB + unabridged Audiobook into 1 occurrence while isolating adaptations", async () => {
    const progress = new ConsumptionProgressService(db);

    const r1 = await progress.recordProgress(ownerId, {
      workType: "book",
      workId: bookId,
      representationId: repEpub,
      locator: epubLocator({ href: "ch1.xhtml", totalProgression: 0.4 }),
      mappingQuality: "exact",
      sourceType: "feylore",
    });
    const r2 = await progress.recordProgress(ownerId, {
      workType: "audiobook",
      workId: audioId,
      representationId: repAudio,
      locator: temporalLocator({ positionSeconds: 700, durationSeconds: 1000 }),
      mappingQuality: "exact",
      sourceType: "feylore",
    });
    const r3 = await progress.recordProgress(ownerId, {
      workType: "book",
      workId: bookId,
      representationId: repEpub,
      locator: epubLocator({ href: "ch10.xhtml", totalProgression: 1 }),
      mappingQuality: "exact",
      sourceType: "feylore",
      completed: true,
    });

    expect(r1.occurrenceId).toBe(r2.occurrenceId);
    expect(r2.occurrenceId).toBe(r3.occurrenceId);

    const movieRes = await progress.recordProgress(ownerId, {
      workType: "movie",
      workId: movieId,
      locator: temporalLocator({ positionSeconds: 300, durationSeconds: 7200 }),
      mappingQuality: "exact",
      sourceType: "feylore",
    });
    expect(movieRes.occurrenceId).not.toBe(r1.occurrenceId);

    // Backward browse preserves completedAt
    const back = await progress.recordProgress(ownerId, {
      workType: "book",
      workId: bookId,
      representationId: repEpub,
      locator: epubLocator({ href: "ch2.xhtml", totalProgression: 0.15 }),
      mappingQuality: "exact",
      sourceType: "feylore",
    });
    expect(back.progress.completedAt?.getTime()).toBe(
      r3.progress.completedAt?.getTime(),
    );

    // Approximate mapping cannot overwrite exact native resume
    const approx = await progress.recordProgress(ownerId, {
      workType: "book",
      workId: bookId,
      representationId: repEpub,
      locator: epubLocator({ href: "ch5.xhtml", totalProgression: 0.5 }),
      mappingQuality: "approximate",
      sourceType: "approx_adapter",
    });
    expect(approx.outcome).toBe("stale");

    // Explicit repeat creates occurrence #2
    const repeat = await progress.startRepeatOccurrence(ownerId, {
      workType: "book",
      workId: bookId,
    });
    expect(repeat.occurrenceNumber).toBe(2);
    expect(repeat.isRepeat).toBe(true);
  });

  it("handles variable speeds, uncertain overlap bounds, merge/split, dismiss/restore, and permanent delete", async () => {
    const sessions = new ConsumptionSessionService(db);

    const s1 = await sessions.recordHeartbeat(ownerId, {
      mediaType: "audiobooks",
      workType: "audiobook",
      workId: audioId,
      startedAt: "2026-06-01T10:00:00.000Z",
      endedAt: "2026-06-01T10:05:00.000Z", // 300s span with 60s active -> UNCERTAIN placement!
      activeSeconds: 60,
      playbackSpeed: 1,
    });
    await sessions.recordHeartbeat(ownerId, {
      sessionId: s1!.id,
      mediaType: "audiobooks",
      workType: "audiobook",
      workId: audioId,
      startedAt: "2026-06-01T10:05:01.000Z",
      endedAt: "2026-06-01T10:06:01.000Z", // 60s span with 60s active -> EXACT placement
      activeSeconds: 60,
      playbackSpeed: 2,
    });
    await sessions.recordHeartbeat(ownerId, {
      sessionId: s1!.id,
      mediaType: "audiobooks",
      workType: "audiobook",
      workId: audioId,
      startedAt: "2026-06-01T10:06:02.000Z",
      endedAt: "2026-06-01T10:06:20.000Z",
      activeSeconds: 60,
      playbackSpeed: 2,
      isSeekOrBuffer: true,
    });
    await sessions.syncSessionStatFact(ownerId, s1!.id);

    const listed = await sessions.listSessions(ownerId, {
      workType: "audiobook",
      workId: audioId,
    });
    expect(listed[0]!.intervals).toHaveLength(2);
    expect(listed[0]!.session.activeDurationSeconds).toBe(120);
    expect(listed[0]!.session.contentDurationConsumedSeconds).toBe(180);

    const summary = computeOverlapSafeDuration(listed);
    expect(summary.hasUncertainOverlap).toBe(true);
    expect(summary.exactUnionSeconds).toBe(60);
    expect(summary.uniqueActiveSecondsMax).toBe(120);

    // Edit preserves originalValuesJson
    const edited = await sessions.editSession(ownerId, s1!.id, {
      notes: "Corrected session",
      activeDurationSeconds: 150,
    });
    expect(edited.provenance).toBe("corrected");
    expect(edited.originalValuesJson).not.toBeNull();

    // Dismiss removes stats fact; restore recreates it
    await sessions.dismissSession(ownerId, s1!.id, "dup");
    await sessions.syncSessionStatFact(ownerId, s1!.id);
    const dismissedFacts = await db
      .select()
      .from(schema.userStatFacts)
      .where(
        and(
          eq(schema.userStatFacts.userId, ownerId),
          eq(schema.userStatFacts.sourceKey, s1!.id),
        ),
      );
    expect(dismissedFacts).toHaveLength(0);

    await sessions.restoreSession(ownerId, s1!.id);
    await sessions.syncSessionStatFact(ownerId, s1!.id);

    // Split + merge
    const split = await sessions.splitSession(
      ownerId,
      s1!.id,
      "2026-06-01T10:05:00.500Z",
    );
    expect(split.second.splitFromSessionId).toBe(s1!.id);

    const merged = await sessions.mergeSessions(ownerId, [
      split.first.id,
      split.second.id,
    ]);
    expect(merged.id).toBe(split.first.id);

    // Permanent delete removes row + stats fact
    await sessions.permanentlyDeleteSession(ownerId, merged.id);
    const left = await db
      .select()
      .from(schema.consumptionSessions)
      .where(eq(schema.consumptionSessions.id, merged.id));
    expect(left).toHaveLength(0);
  });

  it("enforces 3-level visibility, blocking, Journal equivalent-Work projection, tombstones, and HTTP Work-access/ownership", async () => {
    const audience = new ContentAudiencePolicyService(db);
    const journal = new JournalService(db, audience);
    const reviews = new UserReviewService(db, audience);
    const progress = new ConsumptionProgressService(db);
    const sync = new ProgressSyncEngine(db, progress);

    await journal.createEntry(ownerId, {
      workType: "audiobook",
      workId: audioId,
      kind: "note",
      content: "Shared equivalent note",
      visibility: "private",
    });
    const proj = await journal.projectWorkJournal(ownerId, "book", bookId);
    expect(
      proj.some(
        (i) => i.isEquivalentWork && i.content === "Shared equivalent note",
      ),
    ).toBe(true);

    await reviews.upsertReview(ownerId, {
      workType: "book",
      workId: bookId,
      status: "published",
      summary: "Followers review",
      visibility: "followers",
    });
    expect(
      await reviews.listCommunityReviewsForWork(followerId, "book", bookId),
    ).toHaveLength(1);
    expect(
      await reviews.listCommunityReviewsForWork(blockedId, "book", bookId),
    ).toHaveLength(0);
    expect(
      await reviews.listCommunityReviewsForWork(outsiderId, "book", bookId),
    ).toHaveLength(0);

    // External tombstone prevents re-import
    await sync.setPolicyDirection({
      userId: ownerId,
      adapterKey: "kosync",
      category: "progress",
      direction: "import_only",
    });
    await sync.recordTombstone({
      userId: ownerId,
      recordKind: "progress",
      sourceType: "kosync",
      connectionId: null,
      externalRecordId: "evt-tomb-1",
    });
    const tombRes = await sync.ingestExternalProgress({
      userId: ownerId,
      adapterKey: "kosync",
      connectionId: null,
      appCredentialId: null,
      workType: "book",
      workId: bookId,
      representationId: repEpub,
      externalEventId: "evt-tomb-1",
      locator: epubLocator({ href: "ch1.xhtml", totalProgression: 0.2 }),
      nativeProvenance: {
        scheme: "koreader_xpointer",
        rawValue: "/body/DocFragment[1]/body/p[1]",
        receivedAt: new Date().toISOString(),
      },
      mappingQuality: "exact",
    });
    expect(tombRes.outcome).toBe("skipped_tombstone");

    // HTTP-level Work-access & ownership enforcement
    const app = Fastify();
    app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
      const code = err.statusCode ?? 500;
      reply.code(code).send({ error: err.message });
    });
    app.decorateRequest("user", null);
    app.addHook("preHandler", async (request) => {
      const uid = request.headers["x-test-user-id"];
      if (typeof uid === "string") {
        request.user = {
          id: uid,
          email: "t@test.local",
          discriminator: "2046",
          profileHandle: "t",
          displayName: "T",
          locale: "en",
          permissions: new Set(["books.read"]), // NO library-mutation write permission!
          roleNames: ["member"],
          sessionId: "s",
        };
      }
    });
    registerCanonicalJournalRoutes(app, db);
    await app.ready();

    // Standalone Journal entry succeeds with NO library write permission
    const standalone = await app.inject({
      method: "POST",
      url: "/api/v1/journal/entries",
      headers: { "x-test-user-id": outsiderId },
      payload: { kind: "note", content: "My standalone note" },
    });
    expect(standalone.statusCode).toBe(201);

    // Outsider WITHOUT access to bookId is blocked from creating a Work-linked entry
    const denied = await app.inject({
      method: "POST",
      url: "/api/v1/journal/entries",
      headers: { "x-test-user-id": outsiderId },
      payload: {
        workType: "book",
        workId: bookId,
        kind: "note",
        content: "Nope",
      },
    });
    expect(denied.statusCode, denied.body).toBe(403);

    // Follower WITH read-only access (no books.write!) CAN create their own entry
    const allowed = await app.inject({
      method: "POST",
      url: "/api/v1/journal/entries",
      headers: { "x-test-user-id": followerId },
      payload: {
        workType: "book",
        workId: bookId,
        kind: "note",
        content: "Read-only allowed",
      },
    });
    expect(allowed.statusCode).toBe(201);

    // Outsider CANNOT mutate or delete follower's entry
    const createdId = (allowed.json() as { data: { id: string } }).data.id;
    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/journal/entries/${createdId}`,
      headers: { "x-test-user-id": outsiderId },
    });
    expect(crossDelete.statusCode).toBe(404);

    await app.close();
  });

  it("handles simulated KOSync HTTP auth, PUT/GET round-trip, and revoked credential rejection", async () => {
    const creds = new ClientAppCredentialsService(
      db,
      "test-config-secret-0123456789abcdef",
    );
    const created = await creds.createForUser(
      ownerId,
      `ko_${ownerId.slice(0, 8)}`,
      { label: "KOReader Test", clientType: "kosync" },
    );

    const md5Doc = `ko${randomUUID().replace(/-/g, "").slice(0, 30)}`;
    const exprId = randomUUID();
    const manifId = randomUUID();
    const kosyncRep = randomUUID();

    await db.insert(schema.creativeWorkExpressions).values({
      id: exprId,
      workType: "book",
      workId: bookId,
    });
    await db.insert(schema.creativeWorkManifestations).values({
      id: manifId,
      expressionId: exprId,
    });
    await db.insert(schema.representations).values({
      id: kosyncRep,
      manifestationId: manifId,
      format: "epub",
      domainModule: "books",
      status: "active",
    });
    await db.insert(schema.representationSyncIdentifiers).values({
      id: randomUUID(),
      representationId: kosyncRep,
      scheme: "kosync_md5",
      identifier: md5Doc,
    });

    const syncEngine = new ProgressSyncEngine(
      db,
      new ConsumptionProgressService(db),
    );
    await syncEngine.setPolicyDirection({
      userId: ownerId,
      adapterKey: "kosync",
      appCredentialId: created.id,
      category: "progress",
      direction: "bidirectional",
    });

    const app = Fastify();
    app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
      reply.code(err.statusCode ?? 500).send({ error: err.message });
    });
    registerKosyncRoutes(app, db, creds);
    await app.ready();

    // 1. Valid auth succeeds
    const authOk = await app.inject({
      method: "GET",
      url: "/api/v1/sync/kosync/users/auth",
      headers: {
        "x-auth-user": created.clientLogin,
        "x-auth-key": created.appPassword,
      },
    });
    expect(authOk.statusCode).toBe(200);

    // 2. PUT progress stores canonical locator + preserved XPointer
    const xptr = "/body/DocFragment[1]/body/p[2]/text().6";
    const putRes = await app.inject({
      method: "PUT",
      url: "/api/v1/sync/kosync/syncs/progress",
      headers: {
        "x-auth-user": created.clientLogin,
        "x-auth-key": created.appPassword,
      },
      payload: {
        document: md5Doc,
        progress: xptr,
        percentage: 0.35,
        device: "KOReader-Sim",
      },
    });
    expect(putRes.statusCode).toBe(200);

    // 3. GET progress returns preserved XPointer and percentage
    const getRes = await app.inject({
      method: "GET",
      url: `/api/v1/sync/kosync/syncs/progress/${md5Doc}`,
      headers: {
        "x-auth-user": created.clientLogin,
        "x-auth-key": created.appPassword,
      },
    });
    expect(getRes.statusCode).toBe(200);
    const body = getRes.json() as { progress: string; percentage: number };
    expect(body.progress).toBe(xptr);
    expect(body.percentage).toBeCloseTo(0.35);

    // 4. Revoke credential -> subsequent requests return 401
    await creds.revokeForUser(ownerId, created.id);
    const afterRevoke = await app.inject({
      method: "GET",
      url: "/api/v1/sync/kosync/users/auth",
      headers: {
        "x-auth-user": created.clientLogin,
        "x-auth-key": created.appPassword,
      },
    });
    expect(afterRevoke.statusCode).toBe(401);

    await app.close();
    await db
      .delete(schema.representations)
      .where(eq(schema.representations.id, kosyncRep));
    await db
      .delete(schema.creativeWorkExpressions)
      .where(eq(schema.creativeWorkExpressions.id, exprId));
  });
});
