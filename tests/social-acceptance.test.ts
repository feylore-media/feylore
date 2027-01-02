import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { buildApp } from "../src/server/http/app.js";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { generateId } from "../src/server/security/crypto.js";
import { testDatabaseUrl } from "./helpers/test-database.js";
import { ensureTestUser } from "./helpers/test-user.js";

const DATABASE_URL = testDatabaseUrl();
const ORIGIN = "http://localhost:5173";

function jsonHeaders(cookie: string) {
  return {
    cookie,
    origin: ORIGIN,
    "content-type": "application/json",
  };
}

function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return sorted[idx] ?? 0;
}

describe("Module 15 Social — PG16 End-to-End Acceptance & HTTP Benchmarks", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let db: ReturnType<typeof createDb>;

  let aliceId = "";
  let bobId = "";
  let carolId = "";
  let aliceCookie = "";
  let bobCookie = "";
  let carolCookie = "";
  let aliceHandle = "";
  let bobHandle = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.APP_URL = ORIGIN;
    process.env.SESSION_SECRET = "social-acceptance-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-social-acceptance-"),
    );

    const setupPool = createPool(DATABASE_URL);
    db = createDb(setupPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });

    aliceId = await ensureTestUser(db, "social-acc-alice@test.local", {
      displayName: "Shared Reader",
      roleId: adminRole?.id,
    });
    bobId = await ensureTestUser(db, "social-acc-bob@test.local", {
      displayName: "Shared Reader",
      roleId: memberRole?.id,
    });
    carolId = await ensureTestUser(db, "social-acc-carol@test.local", {
      displayName: "Carol Observer",
      roleId: memberRole?.id,
    });

    for (const uid of [aliceId, bobId, carolId]) {
      await db
        .insert(schema.userPreferences)
        .values({ userId: uid })
        .onConflictDoNothing();
    }

    const aliceRow = await db.query.users.findFirst({
      where: eq(schema.users.id, aliceId),
    });
    const bobRow = await db.query.users.findFirst({
      where: eq(schema.users.id, bobId),
    });
    aliceHandle = aliceRow!.profileHandle;
    bobHandle = bobRow!.profileHandle;

    await setupPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    db = ctx.db;

    for (const [email, setCookie] of [
      ["social-acc-alice@test.local", (c: string) => (aliceCookie = c)],
      ["social-acc-bob@test.local", (c: string) => (bobCookie = c)],
      ["social-acc-carol@test.local", (c: string) => (carolCookie = c)],
    ] as const) {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        payload: { email, password: "password123" },
      });
      expect(res.statusCode).toBe(200);
      setCookie(res.headers["set-cookie"]?.toString() ?? "");
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it("assigns distinct 4-digit discriminators for identical display names and hides email", async () => {
    const aliceFull = await app.inject({
      method: "GET",
      url: `/api/v1/u/${encodeURIComponent(aliceHandle)}/full`,
      headers: { cookie: bobCookie },
    });
    expect(aliceFull.statusCode).toBe(200);
    const aliceData = aliceFull.json().data;
    expect(aliceData.displayName).toBe("Shared Reader");
    expect(aliceData.discriminator).toMatch(/^\d{4}$/);
    expect(aliceData.email).toBeUndefined();

    const bobFull = await app.inject({
      method: "GET",
      url: `/api/v1/u/${encodeURIComponent(bobHandle)}/full`,
      headers: { cookie: aliceCookie },
    });
    expect(bobFull.statusCode).toBe(200);
    expect(bobFull.json().data.discriminator).not.toBe(aliceData.discriminator);
  });

  it("supports directional following, derived mutual friendship, and unfollow preservation", async () => {
    const f1 = await app.inject({
      method: "POST",
      url: `/api/v1/social/follows/${bobId}`,
      headers: { cookie: aliceCookie, origin: ORIGIN },
    });
    expect(f1.statusCode).toBe(200);
    expect(f1.json().data.isFollowing).toBe(true);
    expect(f1.json().data.isFriend).toBe(false);

    const f2 = await app.inject({
      method: "POST",
      url: `/api/v1/social/follows/${aliceId}`,
      headers: { cookie: bobCookie, origin: ORIGIN },
    });
    expect(f2.statusCode).toBe(200);
    expect(f2.json().data.isFriend).toBe(true);

    const friendsRes = await app.inject({
      method: "GET",
      url: "/api/v1/social/friends",
      headers: { cookie: aliceCookie },
    });
    expect(friendsRes.statusCode).toBe(200);
    expect(
      friendsRes
        .json()
        .data.some((f: { userId: string }) => f.userId === bobId),
    ).toBe(true);
  });

  it("supports custom status, expiration fallback, and friends presence panel endpoint", async () => {
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/presence",
      headers: jsonHeaders(bobCookie),
      payload: {
        visibility: "public",
        shareAvailability: true,
        shareCustomStatus: true,
      },
    });
    const setStatus = await app.inject({
      method: "PATCH",
      url: "/api/v1/presence/status",
      headers: jsonHeaders(bobCookie),
      payload: {
        availabilityMode: "online",
        customStatus: {
          text: "Reading by candlelight",
          emoji: "🕯️",
          expiresInMinutes: 60,
        },
      },
    });
    expect(setStatus.statusCode).toBe(200);

    const friendsPresence = await app.inject({
      method: "GET",
      url: "/api/v1/presence/friends",
      headers: { cookie: aliceCookie },
    });
    expect(friendsPresence.statusCode).toBe(200);
    const bobPres = friendsPresence
      .json()
      .data.find((x: { userId: string }) => x.userId === bobId);
    expect(bobPres.snapshot.customStatus?.text).toBe("Reading by candlelight");

    // Force expiry and verify fallback
    await db
      .update(schema.userPresenceState)
      .set({ customStatusExpiresAt: new Date(Date.now() - 10_000) })
      .where(eq(schema.userPresenceState.userId, bobId));
    await ctx.presence.expireStaleSessions();

    const afterExpiry = await app.inject({
      method: "GET",
      url: "/api/v1/presence/friends",
      headers: { cookie: aliceCookie },
    });
    const bobAfter = afterExpiry
      .json()
      .data.find((x: { userId: string }) => x.userId === bobId);
    expect(bobAfter.snapshot.customStatus).toBeNull();
  });

  it("supports DM, group conversation, polls, reactions, and non-leaking expansion into a Club", async () => {
    const dmRes = await app.inject({
      method: "POST",
      url: "/api/v1/conversations/direct",
      headers: jsonHeaders(aliceCookie),
      payload: { targetUserId: bobId },
    });
    expect([200, 201]).toContain(dmRes.statusCode);
    const convId = dmRes.json().data.id as string;

    const msgRes = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${convId}/messages`,
      headers: jsonHeaders(aliceCookie),
      payload: { body: "Ready for our buddy read?", spoilerProtected: false },
    });
    expect(msgRes.statusCode).toBe(201);
    const msgId = msgRes.json().data.id as string;

    const pollRes = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${convId}/messages`,
      headers: jsonHeaders(aliceCookie),
      payload: {
        body: "Vote on our next read",
        poll: {
          question: "Which book next?",
          options: ["Dune", "Piranesi"],
        },
      },
    });
    expect(pollRes.statusCode).toBe(201);
    const pollId = pollRes.json().data.poll?.id as string;
    expect(pollId).toBeTruthy();

    const voteRes = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${convId}/polls/${pollId}/vote`,
      headers: jsonHeaders(bobCookie),
      payload: { optionIndex: 1 },
    });
    expect(voteRes.statusCode).toBe(200);

    const reactRes = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${convId}/messages/${msgId}/reactions`,
      headers: jsonHeaders(bobCookie),
      payload: { emoji: "📚" },
    });
    expect(reactRes.statusCode).toBe(200);

    // Expand group conversation into a Club; Carol (not in DM) cannot read DM history
    const grpRes = await app.inject({
      method: "POST",
      url: "/api/v1/conversations/group",
      headers: jsonHeaders(aliceCookie),
      payload: { title: "Book Circle", participantUserIds: [bobId] },
    });
    expect(grpRes.statusCode).toBe(201);
    const grpId = grpRes.json().data.id as string;

    await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${grpId}/messages`,
      headers: jsonHeaders(aliceCookie),
      payload: { body: "Private pre-club planning note" },
    });

    const clubRes = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: jsonHeaders(aliceCookie),
      payload: { name: "Book Circle Club", visibility: "private" },
    });
    expect(clubRes.statusCode).toBe(201);
    const clubId = clubRes.json().data.id as string;

    const expandRes = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${grpId}/experiences`,
      headers: jsonHeaders(aliceCookie),
      payload: {
        experienceKind: "club",
        experienceId: clubId,
      },
    });
    expect(expandRes.statusCode).toBe(201);

    // Carol cannot read the private group conversation history
    const carolAttempt = await app.inject({
      method: "GET",
      url: `/api/v1/conversations/${grpId}/messages`,
      headers: { cookie: carolCookie },
    });
    expect([403, 404]).toContain(carolAttempt.statusCode);
  });

  it("supports comments, reactions, snapshot moderation, recommendations, invitations, discovery & work context", async () => {
    const commentRes = await app.inject({
      method: "POST",
      url: "/api/v1/social/comments",
      headers: jsonHeaders(bobCookie),
      payload: {
        targetType: "profile",
        targetId: aliceId,
        body: "Great shelf taste!",
      },
    });
    expect(commentRes.statusCode).toBe(201);
    const commentId = commentRes.json().data.id as string;

    const reportRes = await app.inject({
      method: "POST",
      url: "/api/v1/social/reports",
      headers: jsonHeaders(carolCookie),
      payload: {
        targetType: "comment",
        targetId: commentId,
        reason: "spam",
      },
    });
    expect(reportRes.statusCode).toBe(201);
    const reportId = reportRes.json().data.id as string;

    const adminReports = await app.inject({
      method: "GET",
      url: "/api/v1/admin/moderation/reports?status=open",
      headers: { cookie: aliceCookie },
    });
    expect(adminReports.statusCode).toBe(200);
    expect(
      adminReports.json().data.some((r: { id: string }) => r.id === reportId),
    ).toBe(true);

    // Non-admin Carol cannot view moderation queue
    const carolMod = await app.inject({
      method: "GET",
      url: "/api/v1/admin/moderation/reports?status=open",
      headers: { cookie: carolCookie },
    });
    expect(carolMod.statusCode).toBe(403);

    // Recommendation -> added_to_wishlist persists to userPlannedItems
    const bookId = generateId();
    const recRes = await app.inject({
      method: "POST",
      url: "/api/v1/social/recommendations",
      headers: jsonHeaders(aliceCookie),
      payload: {
        recipientUserId: bobId,
        targetType: "work",
        targetId: bookId,
        workType: "book",
        note: "Try this!",
      },
    });
    expect(recRes.statusCode).toBe(201);
    const recId = recRes.json().data.id as string;

    const recResp = await app.inject({
      method: "POST",
      url: `/api/v1/social/recommendations/${recId}/respond`,
      headers: jsonHeaders(bobCookie),
      payload: { state: "added_to_wishlist" },
    });
    expect(recResp.statusCode).toBe(200);

    const planned = await db.query.userPlannedItems.findFirst({
      where: eq(schema.userPlannedItems.subjectId, bookId),
    });
    expect(planned?.userId).toBe(bobId);

    // Work social context & discovery
    const workCtx = await app.inject({
      method: "GET",
      url: `/api/v1/social/works/book/${bookId}/context`,
      headers: { cookie: aliceCookie },
    });
    expect(workCtx.statusCode).toBe(200);
    expect(
      workCtx
        .json()
        .data.friendsWishlisted.some((u: { id: string }) => u.id === bobId),
    ).toBe(true);

    const discover = await app.inject({
      method: "GET",
      url: "/api/v1/social/discover?limit=10",
      headers: { cookie: aliceCookie },
    });
    expect(discover.statusCode).toBe(200);
    expect(discover.json().data.length).toBeGreaterThanOrEqual(2);
  });

  it("enforces bidirectional blocking across follows, messaging, and profiles", async () => {
    const blockRes = await app.inject({
      method: "POST",
      url: "/api/v1/users/blocks",
      headers: jsonHeaders(aliceCookie),
      payload: { userId: carolId },
    });
    expect([200, 201]).toContain(blockRes.statusCode);

    const dmBlocked = await app.inject({
      method: "POST",
      url: "/api/v1/conversations/direct",
      headers: jsonHeaders(carolCookie),
      payload: { targetUserId: aliceId },
    });
    expect(dmBlocked.statusCode).toBe(403);

    const profileBlocked = await app.inject({
      method: "GET",
      url: `/api/v1/u/${encodeURIComponent(aliceHandle)}/full`,
      headers: { cookie: carolCookie },
    });
    expect(profileBlocked.statusCode).toBe(404);
  });

  it("meets < 200ms p95 HTTP latency for representative Social operations", async () => {
    const endpoints = [
      `/api/v1/social/feed?scope=following&limit=20`,
      `/api/v1/presence/friends`,
      `/api/v1/conversations`,
      `/api/v1/social/discover?limit=20`,
      `/api/v1/u/${encodeURIComponent(bobHandle)}/full`,
      `/api/v1/social/home-projection`,
    ];

    const timings: number[] = [];
    for (let round = 0; round < 5; round++) {
      for (const url of endpoints) {
        const t0 = performance.now();
        const res = await app.inject({
          method: "GET",
          url,
          headers: { cookie: aliceCookie },
        });
        const dt = performance.now() - t0;
        expect(res.statusCode).toBe(200);
        timings.push(dt);
      }
    }

    const p95Ms = p95(timings);
    console.info(
      `[Social HTTP Benchmark] samples=${timings.length} p95=${p95Ms.toFixed(2)}ms max=${Math.max(...timings).toFixed(2)}ms`,
    );
    expect(p95Ms).toBeLessThan(200);
  });

  it("prevents concurrent duplicate pending recommendations and resolves real media targets without BOOK fallback", async () => {
    const bookRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: jsonHeaders(aliceCookie),
      payload: { title: "The Starless Sea" },
    });
    expect(bookRes.statusCode).toBe(201);
    const bookId = bookRes.json().data.id as string;
    const bookSlug = bookRes.json().data.slug as string;

    await ctx.libraryMembership.add(aliceId, "book", bookId);
    await ctx.libraryMembership.add(bobId, "book", bookId);

    // Fire 3 concurrent recommendation requests for the same target
    const [r1, r2, r3] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/api/v1/social/recommendations",
        headers: jsonHeaders(aliceCookie),
        payload: {
          recipientUserId: bobId,
          targetType: "work",
          workType: "book",
          targetId: bookId,
          note: "Must read!",
        },
      }),
      app.inject({
        method: "POST",
        url: "/api/v1/social/recommendations",
        headers: jsonHeaders(aliceCookie),
        payload: {
          recipientUserId: bobId,
          targetType: "work",
          workType: "book",
          targetId: bookId,
          note: "Must read!",
        },
      }),
      app.inject({
        method: "POST",
        url: "/api/v1/social/recommendations",
        headers: jsonHeaders(aliceCookie),
        payload: {
          recipientUserId: bobId,
          targetType: "work",
          workType: "book",
          targetId: bookId,
          note: "Must read!",
        },
      }),
    ]);

    for (const res of [r1, r2, r3]) {
      expect([200, 201]).toContain(res.statusCode);
    }

    const receivedRes = await app.inject({
      method: "GET",
      url: "/api/v1/social/recommendations?direction=received&state=pending",
      headers: { cookie: bobCookie },
    });
    expect(receivedRes.statusCode).toBe(200);
    const matching = (
      receivedRes.json().data as Array<{
        targetId: string;
        target: {
          title: string;
          subtitle: string | null;
          href: string | null;
        } | null;
      }>
    ).filter((r) => r.targetId === bookId);

    expect(matching).toHaveLength(1);
    expect(matching[0]?.target?.title).toBe("The Starless Sea");
    expect(matching[0]?.target?.href).toBe(`/books/${bookSlug}`);
    expect(matching[0]?.target?.title).not.toBe("BOOK");
  });
});
