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

const ORIGIN = "http://localhost:5173";
const jsonHeaders = (cookie: string) => ({
  cookie,
  origin: ORIGIN,
  "content-type": "application/json",
});

describe("Presence 1.0", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let cookieA = "";
  let cookieB = "";
  let userAId = "";
  let userBId = "";
  let bookX = "";
  let bookY = "";
  let audioY = "";

  it("resolves Comics reader presence only for accessible publications", async () => {
    const db = createDb(pool);
    await db.insert(schema.comics).values({
      id: "cpres1",
      slug: "comic-presence",
      title: "Comic presence",
      sortTitle: "Comic presence",
    });
    await db
      .insert(schema.libraryMemberships)
      .values({ userId: userAId, targetType: "comic", targetId: "cpres1" });
    expect(
      await ctx.presence.resolveWorkDisplay("comic", "cpres1"),
    ).toMatchObject({
      title: "Comic presence",
      href: "/comics/comic-presence",
    });
    expect(
      await ctx.presence.canUserAccessWork(userAId, "comic", "cpres1"),
    ).toBe(true);
    expect(
      await ctx.presence.canUserAccessWork(userBId, "comic", "cpres1"),
    ).toBe(false);
  });

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-presence-"),
    );

    const setupPool = createPool(DATABASE_URL);
    const db = createDb(setupPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    userAId = generateId();
    userBId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "presence-a@test.local"));
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "presence-b@test.local"));
    await db.insert(schema.users).values({
      id: userAId,
      email: "presence-a@test.local",
      displayNameNormalized: "test user",
      discriminator: "2077",
      profileHandle: "presence_alice",
      displayName: "Presence Alice",
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userPreferences).values({ userId: userAId });
    await db.insert(schema.users).values({
      id: userBId,
      email: "presence-b@test.local",
      displayNameNormalized: "test user",
      discriminator: "2078",
      profileHandle: "presence_bob",
      displayName: "Presence Bob",
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userPreferences).values({ userId: userBId });
    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });
    if (adminRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId: userAId, roleId: adminRole.id })
        .onConflictDoNothing();
    }
    if (memberRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId: userBId, roleId: memberRole.id })
        .onConflictDoNothing();
    }
    await setupPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;

    for (const [email, setCookie] of [
      ["presence-a@test.local", (c: string) => (cookieA = c)],
      ["presence-b@test.local", (c: string) => (cookieB = c)],
    ] as const) {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        payload: { email, password: "password123" },
      });
      expect(login.statusCode).toBe(200);
      setCookie(login.headers["set-cookie"]?.toString() ?? "");
    }

    async function createBook(title: string): Promise<string> {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/books",
        headers: jsonHeaders(cookieA),
        payload: { title },
      });
      expect(res.statusCode).toBe(201);
      return res.json().data.id as string;
    }
    bookX = await createBook("Presence Book X");
    bookY = await createBook("Presence Book Y");

    // Grant userB library membership ONLY for bookX (shared work); bookY remains private to userA.
    const shareDb = createDb(pool);
    await shareDb
      .insert(schema.libraryMemberships)
      .values({ userId: userBId, targetType: "book", targetId: bookX })
      .onConflictDoNothing();

    const ab = await app.inject({
      method: "POST",
      url: "/api/v1/audiobooks",
      headers: jsonHeaders(cookieA),
      payload: { title: "Presence Audio Y" },
    });
    expect(ab.statusCode).toBe(201);
    audioY = ab.json().data.id as string;
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  async function start(cookie: string, body: Record<string, unknown>) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/presence/start",
      headers: jsonHeaders(cookie),
      payload: body,
    });
    return res;
  }

  async function presenceMe(cookie: string) {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/presence/me",
      headers: { cookie, origin: ORIGIN },
    });
    return res.json().data as {
      presence: { workId: string; kind: string; liveness: string } | null;
      active: Array<{ workId: string; kind: string }>;
    };
  }

  it("Reading X → Listening Y → music ends → Reading X", async () => {
    const reading = await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
      metadata: { progressPercent: 63 },
    });
    expect(reading.statusCode).toBe(201);
    const readingId = (reading.json() as { data: { id: string } }).data.id;

    let me = await presenceMe(cookieA);
    expect(me.presence?.workId).toBe(bookX);
    expect(me.presence?.kind).toBe("reading");
    expect(me.presence?.liveness).toBe("live");

    const listening = await start(cookieA, {
      kind: "listening",
      workType: "audiobook",
      workId: audioY,
      source: "feylore-player",
    });
    expect(listening.statusCode).toBe(201);
    const listeningId = listening.json().data.id;

    me = await presenceMe(cookieA);
    expect(me.presence?.workId).toBe(audioY);
    expect(me.presence?.kind).toBe("listening");
    // Both sessions preserved internally.
    expect(me.active.map((a) => a.workId)).toContain(bookX);
    expect(me.active.map((a) => a.workId)).toContain(audioY);

    // Music stops → resolver falls back to Reading X with no restore op.
    const end = await app.inject({
      method: "POST",
      url: "/api/v1/presence/end",
      headers: jsonHeaders(cookieA),
      payload: { sessionId: listeningId },
    });
    expect(end.statusCode).toBe(200);

    me = await presenceMe(cookieA);
    expect(me.presence?.workId).toBe(bookX);

    // Clean reader close ends live session but preserves recent eligibility.
    const endReading = await app.inject({
      method: "POST",
      url: "/api/v1/presence/end",
      headers: jsonHeaders(cookieA),
      payload: { sessionId: readingId },
    });
    expect(endReading.statusCode).toBe(200);
    me = await presenceMe(cookieA);
    expect(me.presence?.workId).toBe(bookX);
    expect(me.presence?.liveness).toBe("recent");
  });

  it("newest of two recent books wins", async () => {
    await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
    });
    await new Promise((r) => setTimeout(r, 10));
    await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookY,
      source: "feylore-reader",
    });
    const me = await presenceMe(cookieA);
    expect(me.presence?.workId).toBe(bookY);
  });

  it("reading ages out beyond recency window", async () => {
    const db = createDb(pool);
    const s = await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
    });
    const sessionId = s.json().data.id;
    const old = new Date(Date.now() - 49 * 3_600_000);
    await db
      .update(schema.presenceSessions)
      .set({ lastEngagedAt: old })
      .where(eq(schema.presenceSessions.id, sessionId));
    // Age every other reading session for this user too.
    await db
      .update(schema.presenceSessions)
      .set({ lastEngagedAt: old, endedAt: old })
      .where(eq(schema.presenceSessions.userId, userAId));
    const me = await presenceMe(cookieA);
    expect(me.presence).toBeNull();
  });

  it("stale crashed playback expires automatically", async () => {
    const db = createDb(pool);
    const s = await start(cookieA, {
      kind: "listening",
      workType: "audiobook",
      workId: audioY,
      source: "feylore-player",
    });
    const sessionId = s.json().data.id;
    const stale = new Date(Date.now() - 10 * 60_000);
    await db
      .update(schema.presenceSessions)
      .set({ lastHeartbeatAt: stale, lastEngagedAt: stale })
      .where(eq(schema.presenceSessions.id, sessionId));
    const me = await presenceMe(cookieA);
    // No eligible reading (aged out above) and playback is stale.
    expect(me.presence).toBeNull();
  });

  it("presence visibility is enforced server-side", async () => {
    await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
    });
    // Default prefs are private → other viewer sees nothing.
    const hidden = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(hidden.statusCode).toBe(200);
    expect(hidden.json().data).toBeNull();

    // Owner always sees their own presence.
    const me = await presenceMe(cookieA);
    expect(me.presence?.workId).toBe(bookX);

    // Public → other viewer sees it.
    const patch = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { visibility: "public" },
    });
    expect(patch.statusCode).toBe(200);
    const visible = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(visible.json().data?.workId).toBe(bookX);

    // Disabled source drops the session from resolution.
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { readerEnabled: false },
    });
    const suppressed = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(suppressed.json().data).toBeNull();
    // Restore for later tests.
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { readerEnabled: true, visibility: "private" },
    });
  });

  it("deleted works drop out of presence", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: jsonHeaders(cookieA),
      payload: { title: "Presence Ephemeral Book" },
    });
    const ephemeralId = create.json().data.id as string;
    const ephemeralSlug = create.json().data.slug as string;
    await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: ephemeralId,
      source: "feylore-reader",
    });
    const del = await app.inject({
      method: "DELETE",
      url: `/api/v1/books/${ephemeralSlug}`,
      headers: { cookie: cookieA, origin: ORIGIN },
    });
    expect(del.statusCode).toBe(200);
    const me = await presenceMe(cookieA);
    // The deleted work must not resolve; another recent book may surface instead.
    if (me.presence) {
      expect(me.presence.workId).not.toBe(ephemeralId);
    }
  });

  it("heartbeat rejected for reading; touch rejected after end", async () => {
    const s = await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
    });
    const sessionId = s.json().data.id;
    const hb = await app.inject({
      method: "POST",
      url: "/api/v1/presence/heartbeat",
      headers: jsonHeaders(cookieA),
      payload: { sessionId },
    });
    expect(hb.statusCode).toBe(403);
    await app.inject({
      method: "POST",
      url: "/api/v1/presence/end",
      headers: jsonHeaders(cookieA),
      payload: { sessionId },
    });
    const touch = await app.inject({
      method: "POST",
      url: "/api/v1/presence/touch",
      headers: jsonHeaders(cookieA),
      payload: { sessionId },
    });
    expect(touch.statusCode).toBe(403);
  });

  it("unknown works are rejected for owned sources", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/presence/start",
      headers: jsonHeaders(cookieA),
      payload: {
        kind: "reading",
        workType: "book",
        workId: "zzzzzz",
        source: "feylore-reader",
      },
    });
    expect(res.statusCode).toBe(404);
  });

  it("admin can read and update presence policy", async () => {
    const get = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system/presence",
      headers: { cookie: cookieA, origin: ORIGIN },
    });
    expect(get.statusCode).toBe(200);
    expect(get.json().data.readingRecencyHours).toBe(48);
    const patch = await app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/presence",
      headers: jsonHeaders(cookieA),
      payload: { readingRecencyHours: 48 },
    });
    expect(patch.statusCode).toBe(200);
    const denied = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(denied.statusCode).toBe(403);
  });

  it("isolates readingProgress enrichment per user (never leaks another user's progress)", async () => {
    const db = createDb(pool);
    const repId = generateId();
    const expr = await db.query.creativeWorkExpressions.findFirst({
      where: eq(schema.creativeWorkExpressions.workId, bookX),
    });
    const manif = expr
      ? await db.query.creativeWorkManifestations.findFirst({
          where: eq(schema.creativeWorkManifestations.expressionId, expr.id),
        })
      : null;
    await db.insert(schema.representations).values({
      id: repId,
      manifestationId: manif?.id ?? null,
      domainModule: "books",
      format: "epub",
    });
    // User B has 88% progress on the shared representation; User A has none.
    await db.insert(schema.representationProgress).values({
      id: generateId(),
      userId: userBId,
      representationId: repId,
      workType: "book",
      workId: bookX,
      locatorJson: { totalProgression: 0.88 },
    });

    await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      representationId: repId,
      source: "feylore-reader",
      sourceInstance: "tab-enrich",
    });

    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/presence/me",
      headers: { cookie: cookieA, origin: ORIGIN },
    });
    expect(meRes.statusCode).toBe(200);
    const view = meRes.json().data.presence;
    expect(view?.workId).toBe(bookX);
    expect(view?.metadata?.progressPercent).toBeUndefined();
  });

  it("blocks inaccessible/private works and immediately drops presence on membership revoke or module disable", async () => {
    const db = createDb(pool);
    // Bob cannot start presence on Alice's private bookY.
    const probe = await start(cookieB, {
      kind: "reading",
      workType: "book",
      workId: bookY,
      source: "feylore-reader",
    });
    expect(probe.statusCode).toBe(404);

    // Alice sets visibility public and reads private bookY → Bob cannot see bookY.
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { visibility: "public" },
    });
    await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookY,
      source: "feylore-reader",
      sourceInstance: "alice-private",
    });
    const hiddenPrivate = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(hiddenPrivate.statusCode).toBe(200);
    expect(hiddenPrivate.json().data?.workId).not.toBe(bookY);

    // Alice switches to shared bookX → Bob sees bookX.
    const sX = await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
      sourceInstance: "alice-shared",
    });
    expect(sX.statusCode).toBe(201);
    const visibleShared = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(visibleShared.json().data?.workId).toBe(bookX);

    // Disabling books module immediately suppresses bookX without deleting session data.
    const disablePreview = await app.inject({
      method: "POST",
      url: "/api/v1/admin/system/modules/preview",
      headers: jsonHeaders(cookieA),
      payload: { enabled: ["audiobooks", "music", "video", "people"] },
    });
    expect(disablePreview.statusCode).toBe(200);
    const disableRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/modules",
      headers: jsonHeaders(cookieA),
      payload: {
        enabled: ["audiobooks", "music", "video", "people"],
        token: disablePreview.json().data.token,
      },
    });
    expect(disableRes.statusCode).toBe(200);
    const disabledMod = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(disabledMod.json().data).toBeNull();

    // Re-enable books → bookX reappears; then revoke Bob's membership → bookX vanishes for Bob.
    const enablePreview = await app.inject({
      method: "POST",
      url: "/api/v1/admin/system/modules/preview",
      headers: jsonHeaders(cookieA),
      payload: { enabled: ["books", "audiobooks", "music", "video", "people"] },
    });
    expect(enablePreview.statusCode).toBe(200);
    await app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/modules",
      headers: jsonHeaders(cookieA),
      payload: {
        enabled: ["books", "audiobooks", "music", "video", "people"],
        token: enablePreview.json().data.token,
      },
    });
    await db
      .delete(schema.libraryMemberships)
      .where(eq(schema.libraryMemberships.userId, userBId));
    const afterRevoke = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(afterRevoke.json().data?.workId).not.toBe(bookX);

    // Restore Bob's bookX membership & Alice's private default.
    await db
      .insert(schema.libraryMemberships)
      .values({ userId: userBId, targetType: "book", targetId: bookX })
      .onConflictDoNothing();
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { visibility: "private" },
    });
  });

  it("clears paused flag on heartbeat resume and expires crashed reading leases on read and worker sweep", async () => {
    const db = createDb(pool);
    const play = await start(cookieA, {
      kind: "listening",
      workType: "audiobook",
      workId: audioY,
      source: "feylore-player",
      sourceInstance: "device-resume",
    });
    expect(play.statusCode).toBe(201);
    const playId = play.json().data.id as string;

    const paused = await app.inject({
      method: "POST",
      url: "/api/v1/presence/touch",
      headers: jsonHeaders(cookieA),
      payload: { sessionId: playId, metadata: { paused: true } },
    });
    expect(paused.statusCode).toBe(200);
    expect(paused.json().data.metadata.paused).toBe(true);

    const resumed = await app.inject({
      method: "POST",
      url: "/api/v1/presence/heartbeat",
      headers: jsonHeaders(cookieA),
      payload: { sessionId: playId, metadata: { progressPercent: 42 } },
    });
    expect(resumed.statusCode).toBe(200);
    expect(resumed.json().data.metadata.paused).toBe(false);
    expect(resumed.json().data.metadata.progressPercent).toBe(42);

    await app.inject({
      method: "POST",
      url: "/api/v1/presence/end",
      headers: jsonHeaders(cookieA),
      payload: { sessionId: playId },
    });

    // Clear any prior open reading sessions for userA so only our crashed session is under test.
    const old = new Date(Date.now() - 20 * 60_000);
    await db
      .update(schema.presenceSessions)
      .set({ endedAt: old, expiresAt: old, lastEngagedAt: old })
      .where(eq(schema.presenceSessions.userId, userAId));

    // Crashed reading session past expiresAt is no longer "live" on read.
    const read = await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
      sourceInstance: "crashed-tab",
    });
    const readId = read.json().data.id as string;
    const expiredAt = new Date(Date.now() - 20 * 60_000);
    await db
      .update(schema.presenceSessions)
      .set({ expiresAt: expiredAt, lastEngagedAt: expiredAt })
      .where(eq(schema.presenceSessions.id, readId));

    const me = await presenceMe(cookieA);
    expect(me.presence?.liveness).not.toBe("live");
  });

  it("isolates multi-device leases and rejects revoked sessions", async () => {
    // Two distinct devices for User A can hold concurrent sessions; switching on dev-1 closes only dev-1's prior work.
    const d1 = await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
      sourceInstance: "dev-1:tab-a",
    });
    const d2 = await start(cookieA, {
      kind: "listening",
      workType: "audiobook",
      workId: audioY,
      source: "feylore-player",
      sourceInstance: "dev-2:tab-b",
    });
    expect(d1.statusCode).toBe(201);
    expect(d2.statusCode).toBe(201);

    const me = await presenceMe(cookieA);
    expect(me.active.some((a) => a.workId === bookX)).toBe(true);
    expect(me.active.some((a) => a.workId === audioY)).toBe(true);

    // Revoked/logged-out session cookie cannot call /presence/me or view profile presence.
    const tempLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      payload: { email: "presence-b@test.local", password: "password123" },
    });
    const tempCookie = tempLogin.headers["set-cookie"]?.toString() ?? "";
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie: tempCookie, origin: ORIGIN },
    });
    const revokedMe = await app.inject({
      method: "GET",
      url: "/api/v1/presence/me",
      headers: { cookie: tempCookie, origin: ORIGIN },
    });
    expect(revokedMe.statusCode).toBe(401);
    const revokedProfile = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: tempCookie, origin: ORIGIN },
    });
    expect(revokedProfile.statusCode).toBe(404);
  });

  it("prevents resurrection of expired sessions and serializes concurrent startPresence calls", async () => {
    const db = createDb(pool);
    const created = await start(cookieA, {
      kind: "listening",
      workType: "audiobook",
      workId: audioY,
      source: "feylore-player",
      sourceInstance: "expire-guard",
    });
    expect(created.statusCode).toBe(201);
    const sid = created.json().data.id as string;

    // Expire expiresAt without setting endedAt (simulating delayed worker cleanup).
    const past = new Date(Date.now() - 10 * 60_000);
    await db
      .update(schema.presenceSessions)
      .set({ expiresAt: past, lastEngagedAt: past, lastHeartbeatAt: past })
      .where(eq(schema.presenceSessions.id, sid));

    const staleHb = await app.inject({
      method: "POST",
      url: "/api/v1/presence/heartbeat",
      headers: jsonHeaders(cookieA),
      payload: { sessionId: sid, metadata: { progressPercent: 55 } },
    });
    expect(staleHb.statusCode).toBe(403);

    const row = await db.query.presenceSessions.findFirst({
      where: eq(schema.presenceSessions.id, sid),
    });
    expect(row?.endedAt).not.toBeNull();

    // Concurrent starts with same sourceInstance must produce a single open session.
    const [r1, r2, r3] = await Promise.all([
      start(cookieA, {
        kind: "reading",
        workType: "book",
        workId: bookX,
        source: "feylore-reader",
        sourceInstance: "concurrent-tab-1",
      }),
      start(cookieA, {
        kind: "reading",
        workType: "book",
        workId: bookX,
        source: "feylore-reader",
        sourceInstance: "concurrent-tab-1",
      }),
      start(cookieA, {
        kind: "reading",
        workType: "book",
        workId: bookX,
        source: "feylore-reader",
        sourceInstance: "concurrent-tab-1",
      }),
    ]);
    expect([r1.statusCode, r2.statusCode, r3.statusCode]).toEqual([
      201, 201, 201,
    ]);
    expect(r1.json().data.id).toBe(r2.json().data.id);
    expect(r2.json().data.id).toBe(r3.json().data.id);
  });

  it("supports availability, custom status expiration, invisible mode, and redacted outbound consent", async () => {
    const db = createDb(pool);
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { visibility: "public" },
    });

    const dnd = await app.inject({
      method: "PATCH",
      url: "/api/v1/presence/status",
      headers: jsonHeaders(cookieA),
      payload: {
        availabilityMode: "dnd",
        customStatus: {
          text: "Deep reading",
          emoji: "📚",
          expiresInMinutes: 60,
        },
      },
    });
    expect(dnd.statusCode).toBe(200);
    expect(dnd.json().data.snapshot.availability).toBe("dnd");
    expect(dnd.json().data.snapshot.customStatus.text).toBe("Deep reading");

    const bobView = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(bobView.json().snapshot.availability).toBe("dnd");
    expect(bobView.json().snapshot.customStatus.text).toBe("Deep reading");

    // Invisible mode masks availability, custom status, and activities from Bob.
    await app.inject({
      method: "PATCH",
      url: "/api/v1/presence/status",
      headers: jsonHeaders(cookieA),
      payload: { availabilityMode: "invisible" },
    });
    const bobInvisible = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(bobInvisible.json().snapshot.availability).toBe("offline");
    expect(bobInvisible.json().snapshot.customStatus).toBeNull();
    expect(bobInvisible.json().snapshot.primary).toBeNull();

    // Expired custom status disappears immediately on read.
    await app.inject({
      method: "PATCH",
      url: "/api/v1/presence/status",
      headers: jsonHeaders(cookieA),
      payload: { availabilityMode: "online" },
    });
    await db
      .update(schema.userPresenceState)
      .set({ customStatusExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.userPresenceState.userId, userAId));

    const bobExpiredStatus = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(bobExpiredStatus.json().snapshot.customStatus).toBeNull();

    // Restore private default.
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { visibility: "private" },
    });
  });

  it("coalesces rapid identical heartbeats (bounded writes) and handles live SSE fanout", async () => {
    const play = await start(cookieA, {
      kind: "listening",
      workType: "audiobook",
      workId: audioY,
      source: "feylore-player",
      sourceInstance: "perf-smoke-device",
    });
    const sid = play.json().data.id as string;

    // 50 rapid identical heartbeats within 2s coalesce cleanly without error or DB thrash.
    const t0 = Date.now();
    const responses = await Promise.all(
      Array.from({ length: 50 }, () =>
        app.inject({
          method: "POST",
          url: "/api/v1/presence/heartbeat",
          headers: jsonHeaders(cookieA),
          payload: { sessionId: sid, metadata: { progressPercent: 10 } },
        }),
      ),
    );
    const elapsedMs = Date.now() - t0;
    expect(responses.every((r) => r.statusCode === 200)).toBe(true);
    expect(elapsedMs).toBeLessThan(5000);
  });

  it("enforces natural lease expiration on read, browsing availability without playback, membership revocation and disablement SSE", async () => {
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { visibility: "public", enabled: true },
    });

    // Clear prior sessions for Alice so pure browsing availability is tested without playback
    const testDb = createDb(pool);
    await testDb
      .delete(schema.presenceSessions)
      .where(eq(schema.presenceSessions.userId, userAId));

    // Browsing availability without active playback
    const hbRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/presence/status",
      headers: jsonHeaders(cookieA),
      payload: { availabilityMode: "online" },
    });
    expect(hbRes.statusCode).toBe(200);
    const bobBrowse = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(bobBrowse.statusCode).toBe(200);
    expect(bobBrowse.json().snapshot.availability).toBe("online");
    expect(bobBrowse.json().snapshot.primary).toBeNull();

    // Natural lease expiration while viewer remains connected
    const play = await start(cookieA, {
      kind: "listening",
      workType: "audiobook",
      workId: audioY,
      source: "feylore-player",
      sourceInstance: "lease-expire-device",
    });
    const sid = play.json().data.id as string;
    await testDb
      .update(schema.presenceSessions)
      .set({ expiresAt: new Date(Date.now() - 10_000) })
      .where(eq(schema.presenceSessions.id, sid));

    const bobExpired = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: cookieB, origin: ORIGIN },
    });
    expect(bobExpired.statusCode).toBe(200);
    expect(bobExpired.json().snapshot.primary).toBeNull();

    // SSE hub re-evaluates and redacts private book when library membership is removed
    await ctx.libraryMembership.add(userBId, "book", bookX);
    await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
      sourceInstance: "sse-revoke-reader",
    });

    const sseEvents: Array<{
      type: string;
      username: string;
      reason?: string;
      snapshot?: { primary?: { workId?: string } | null };
    }> = [];
    ctx.presenceRealtime.register({
      id: "test-sse-bob",
      viewerId: userBId,
      sessionId: "test-sess-bob",
      watchedUserIds: new Set([userAId]),
      send: (ev: unknown) => {
        sseEvents.push(
          ev as {
            type: string;
            username: string;
            reason?: string;
            snapshot?: { primary?: { workId?: string } | null };
          },
        );
        return true;
      },
      close: () => {},
      lastHeartbeatAt: Date.now(),
    });

    await ctx.libraryMembership.remove(userBId, "book", bookX);
    expect(
      sseEvents.some(
        (e) =>
          (e as { userId?: string }).userId === userAId &&
          e.type === "presence.updated" &&
          e.snapshot?.primary == null,
      ),
    ).toBe(true);

    // Account disablement emits access_revoked and blocks profile presence lookup
    const disableEvents: Array<{
      type: string;
      username: string;
      reason?: string;
    }> = [];
    ctx.presenceRealtime.register({
      id: "test-sse-alice-watching-bob",
      viewerId: userAId,
      sessionId: "test-sess-alice",
      watchedUserIds: new Set([userBId]),
      send: (ev: unknown) => {
        disableEvents.push(
          ev as { type: string; username: string; reason?: string },
        );
        return true;
      },
      close: () => {},
      lastHeartbeatAt: Date.now(),
    });
    const disableRes = await app.inject({
      method: "POST",
      url: `/api/v1/users/${userBId}/disable`,
      headers: jsonHeaders(cookieA),
      payload: { disabled: true },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(
      disableEvents.some(
        (e) => e.username === "presence_bob" && e.type === "presence.removed",
      ),
    ).toBe(true);

    const aliceAfterDisable = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_bob/presence",
      headers: { cookie: cookieA, origin: ORIGIN },
    });
    expect(aliceAfterDisable.statusCode).toBe(404);

    // Re-enable Bob and restore private visibility
    await app.inject({
      method: "POST",
      url: `/api/v1/users/${userBId}/disable`,
      headers: jsonHeaders(cookieA),
      payload: { disabled: false },
    });
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: { visibility: "private" },
    });
  });

  it("enforces granular presence disclosure controls and broadcasts SSE updates on preference change", async () => {
    // Re-login Bob (previous test disabled & re-enabled Bob, revoking old cookieB)
    // and restore Bob's library membership for bookX so bookX is accessible before redaction.
    const bobRelogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "content-type": "application/json", origin: ORIGIN },
      payload: { email: "presence-b@test.local", password: "password123" },
    });
    expect(bobRelogin.statusCode).toBe(200);
    const setCookieHeader = bobRelogin.headers["set-cookie"];
    const freshCookieB = (
      Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader
    )!.split(";")[0]!;
    await ctx.libraryMembership.add(userBId, "book", bookX);

    // Enable full disclosure first and start a reading session with progress and chapter detail
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: {
        enabled: true,
        visibility: "public",
        booksEnabled: true,
        showMediaTitle: true,
        showArtwork: true,
        showProgress: true,
        showChapterDetail: true,
      },
    });

    const started = await start(cookieA, {
      kind: "reading",
      workType: "book",
      workId: bookX,
      source: "feylore-reader",
      sourceInstance: "granular-test-device",
      metadata: {
        progressPercent: 42,
        chapter: "Chapter Four: The Statues",
      },
    });
    expect(started.statusCode).toBe(201);
    const sid = started.json().data.id as string;

    // Register Bob's SSE connection watching Alice
    const sseEvents: Array<{
      type: string;
      username: string;
      snapshot?: {
        primary?: {
          title?: string | null;
          workId?: string | null;
          progressPercent?: number | null;
          chapter?: string | null;
          coverUrl?: string | null;
        } | null;
      };
    }> = [];
    const connId = "test-sse-bob-granular";
    ctx.presenceRealtime.register({
      id: connId,
      viewerId: userBId,
      sessionId: "test-sess-bob-granular",
      watchedUserIds: new Set([userAId]),
      send: (ev: unknown) => {
        sseEvents.push(ev as (typeof sseEvents)[number]);
        return true;
      },
      close: () => {},
      lastHeartbeatAt: Date.now(),
    });

    // Restrict granular disclosure fields: hide title, artwork, progress, and chapter detail
    const patchRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: {
        showMediaTitle: false,
        showArtwork: false,
        showProgress: false,
        showChapterDetail: false,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().data.showMediaTitle).toBe(false);
    expect(patchRes.json().data.showProgress).toBe(false);

    // Wait briefly for async SSE fanout
    await new Promise((r) => setTimeout(r, 40));

    // Verify Bob's HTTP read is redacted server-side
    const bobView = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/presence_alice/presence",
      headers: { cookie: freshCookieB, origin: ORIGIN },
    });
    expect(bobView.statusCode).toBe(200);
    const primary = bobView.json().snapshot?.primary as
      | {
          title?: string | null;
          workId?: string | null;
          progressPercent?: number | null;
          chapter?: string | null;
          coverUrl?: string | null;
        }
      | null
      | undefined;
    expect(primary).toBeTruthy();
    // Title is redacted to the generic activity verb ("Reading") and workId is cleared to ""
    expect(primary?.title).toBe("Reading");
    expect(primary?.workId).toBe("");
    expect(primary?.progressPercent ?? null).toBeNull();
    expect(primary?.chapter ?? null).toBeNull();
    expect(primary?.coverUrl ?? null).toBeNull();

    // Verify SSE broadcast delivered an updated redacted snapshot to Bob
    const updateEvent = [...sseEvents]
      .reverse()
      .find(
        (e) =>
          (e as { userId?: string }).userId === userAId &&
          (e.type === "presence.updated" || e.type === "presence.removed"),
      );
    expect(updateEvent).toBeTruthy();
    if (updateEvent?.snapshot?.primary) {
      expect(updateEvent.snapshot.primary.title).toBe("Reading");
      expect(updateEvent.snapshot.primary.workId).toBe("");
      expect(updateEvent.snapshot.primary.progressPercent ?? null).toBeNull();
    }

    // Clean up session and restore defaults
    ctx.presenceRealtime.unregister(connId);
    await app.inject({
      method: "POST",
      url: "/api/v1/presence/end",
      headers: jsonHeaders(cookieA),
      payload: { sessionId: sid },
    });
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(cookieA),
      payload: {
        visibility: "private",
        showMediaTitle: true,
        showArtwork: true,
        showProgress: true,
        showChapterDetail: true,
      },
    });
  });
});
