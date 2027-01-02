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
import type { AppContext } from "../src/server/context.js";

const DATABASE_URL = testDatabaseUrl();

describe("Module 20 — Calendar, Upcoming, Following, Wishlist, Reminders & iCal Acceptance", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let ctx: AppContext;
  let db: ReturnType<typeof createDb>;

  let aliceId = "";
  let bobId = "";
  let aliceCookie = "";
  let bobCookie = "";
  let aliceBookId = "";
  let liveChannelId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-m20-acc-"),
    );

    pool = createPool(DATABASE_URL);
    db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    pool = built.pool;
    ctx = built.ctx;

    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });
    const curatorRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.CURATOR),
    });

    aliceId = generateId();
    bobId = generateId();
    for (const [id, email, handle, disc] of [
      [aliceId, "m20-alice@test.local", "m20alice", "3001"],
      [bobId, "m20-bob@test.local", "m20bob", "3002"],
    ] as const) {
      await db.delete(schema.users).where(eq(schema.users.email, email));
      await db.insert(schema.users).values({
        id,
        email,
        displayName: handle,
        displayNameNormalized: handle,
        discriminator: disc,
        profileHandle: handle,
        passwordHash: await hash("password123"),
      });
      await db.insert(schema.userPreferences).values({
        userId: id,
        timezone: id === aliceId ? "America/Los_Angeles" : "Asia/Tokyo",
      });
      if (memberRole) {
        await db
          .insert(schema.userRoles)
          .values({ userId: id, roleId: memberRole.id });
      }
      if (id === aliceId && curatorRole) {
        await db
          .insert(schema.userRoles)
          .values({ userId: id, roleId: curatorRole.id });
      }
    }

    // Bob owns a public club (Alice NOT a member), a public goal, and a public challenge (Alice NOT joined)
    const bobClubId = generateId();
    await db.insert(schema.clubs).values({
      id: bobClubId,
      ownerUserId: bobId,
      name: "Bob Public Club",
      visibility: "public",
    });
    await db.insert(schema.clubMembers).values({
      clubId: bobClubId,
      userId: bobId,
      joinedAt: new Date(),
    });
    await db.insert(schema.clubReads).values({
      id: generateId(),
      clubId: bobClubId,
      workSubjectType: "book",
      candidateSnapshot: {
        title: "Bob Secret Public Club Book",
        authors: ["Author"],
        genres: [],
        contentWarnings: [],
        providerIdentifiers: {},
        provenance: [],
      },
      status: "scheduled",
      startDate: new Date("2027-04-15T00:00:00.000Z"),
      targetEndDate: new Date("2027-04-30T00:00:00.000Z"),
    });

    await db.insert(schema.goals).values({
      id: generateId(),
      userId: bobId,
      title: "Bob Public Goal",
      visibility: "app",
      metric: "books",
      aggregation: { kind: "count" },
      target: 10,
      activity: "finish",
      basis: "completed",
      endsAt: new Date("2027-04-20T00:00:00.000Z"),
      recurrenceKind: "none",
      recurrenceInterval: 1,
      timezone: "UTC",
      domains: ["book"],
    });

    await db.insert(schema.challenges).values({
      id: generateId(),
      format: "simple",
      creatorUserId: bobId,
      title: "Bob Unjoined Public Challenge",
      visibility: "public",
      joinPolicy: "open",
      participationMode: "personal",
      exclusivityMode: "distinct_per_objective",
      state: "active",
      startsAt: new Date("2027-04-01T00:00:00.000Z"),
      endsAt: new Date("2027-04-25T00:00:00.000Z"),
    });

    // Alice has a book and a favorited Live TV channel with EPG program
    aliceBookId = "m20bk1";
    await db.delete(schema.books).where(eq(schema.books.id, aliceBookId));
    await db.insert(schema.books).values({
      id: aliceBookId,
      slug: "m20-alice-book",
      slugStatus: "canonical",
      title: "Alice Upcoming Book",
    });
    await db.insert(schema.libraryMemberships).values({
      userId: aliceId,
      targetType: "book",
      targetId: aliceBookId,
    });

    const playlistId = generateId();
    liveChannelId = generateId();
    await db.insert(schema.liveTvPlaylists).values({
      id: playlistId,
      ownerUserId: aliceId,
      visibility: "personal",
      name: "Alice IPTV",
      sourceKind: "manual",
    });
    await db.insert(schema.liveTvChannels).values({
      id: liveChannelId,
      playlistId,
      name: "SciFi HD",
      streamUrl: "https://example.invalid/scifi.m3u8",
      mediaKind: "video",
      streamFormat: "hls",
      enabled: true,
    });
    await db.insert(schema.liveTvPrograms).values({
      id: generateId(),
      channelId: liveChannelId,
      title: "Midnight Space Opera",
      startsAt: new Date("2027-04-10T18:00:00.000Z"),
      endsAt: new Date("2027-04-10T19:00:00.000Z"),
      programKey: `scifi:2027-04-10T18:00:00.000Z`,
    });
    await db.insert(schema.userFavorites).values({
      userId: aliceId,
      subjectType: "live_tv_channel",
      subjectId: liveChannelId,
    });

    const loginA = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "m20-alice@test.local", password: "password123" },
    });
    aliceCookie = loginA.headers["set-cookie"]?.toString() ?? "";

    const loginB = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "m20-bob@test.local", password: "password123" },
    });
    bobCookie = loginB.headers["set-cookie"]?.toString() ?? "";
  }, 60000);

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("excludes unjoined public clubs, other users' goals, unjoined challenges, and default EPG clutter", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/calendar?from=2027-04-01&to=2027-04-30",
      headers: { cookie: aliceCookie, origin: "http://localhost:5173" },
    });
    expect(res.statusCode).toBe(200);
    const titles = (res.json().data as Array<{ label: string }>).map(
      (e) => e.label,
    );
    expect(titles.some((t) => t.includes("Bob Public Club"))).toBe(false);
    expect(titles.some((t) => t.includes("Bob Public Goal"))).toBe(false);
    expect(
      titles.some((t) => t.includes("Bob Unjoined Public Challenge")),
    ).toBe(false);
    expect(titles.some((t) => t.includes("Midnight Space Opera"))).toBe(false);

    // Programming filter reveals followed Live TV EPG
    const progRes = await app.inject({
      method: "GET",
      url: "/api/v1/calendar?from=2027-04-01&to=2027-04-30&sources=programming",
      headers: { cookie: aliceCookie, origin: "http://localhost:5173" },
    });
    expect(progRes.statusCode).toBe(200);
    const progTitles = (progRes.json().data as Array<{ label: string }>).map(
      (e) => e.label,
    );
    expect(progTitles.some((t) => t.includes("Midnight Space Opera"))).toBe(
      true,
    );
  });

  it("supports personal events, RFC 5545 monthly recurrence, exceptions, and iCal export/feed revocation", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/calendar/personal-events",
      headers: {
        cookie: aliceCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        title: "End-of-Month Book Salon",
        allDay: true,
        allDayStart: "2027-01-31",
        allDayEnd: "2027-01-31",
        timezone: "America/Los_Angeles",
        recurrenceRule: { freq: "monthly", interval: 1, byMonthDay: 31 },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const evId = createRes.json().data.id as string;

    // Skip March 31 occurrence
    const exRes = await app.inject({
      method: "PUT",
      url: `/api/v1/calendar/personal-events/${evId}/exceptions/2027-03-31`,
      headers: {
        cookie: aliceCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { kind: "cancelled" },
    });
    expect(exRes.statusCode).toBe(200);

    const calRes = await app.inject({
      method: "GET",
      url: "/api/v1/calendar?from=2027-01-01&to=2027-05-31&sources=personal",
      headers: { cookie: aliceCookie, origin: "http://localhost:5173" },
    });
    const dates = (
      calRes.json().data as Array<{ releaseDate: string | null }>
    ).map((e) => e.releaseDate);
    expect(dates).toContain("2027-01-31");
    expect(dates).not.toContain("2027-03-31");
    expect(dates).toContain("2027-05-31");

    // Export .ics and create revocable busy_only feed
    const icsRes = await app.inject({
      method: "GET",
      url: "/api/v1/calendar/export.ics?from=2027-01-01&to=2027-05-31&sources=personal",
      headers: { cookie: aliceCookie, origin: "http://localhost:5173" },
    });
    expect(icsRes.statusCode).toBe(200);
    expect(icsRes.body).toContain("RRULE:FREQ=MONTHLY;BYMONTHDAY=31");
    expect(icsRes.body).toContain("EXDATE;VALUE=DATE:20270331");

    const feedRes = await app.inject({
      method: "POST",
      url: "/api/v1/calendar/feeds",
      headers: {
        cookie: aliceCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Busy Feed",
        privacyMode: "busy_only",
        sources: ["personal"],
      },
    });
    expect(feedRes.statusCode).toBe(201);
    const { id: feedId, feedPath } = feedRes.json().data as {
      id: string;
      feedPath: string;
    };

    const getFeed = await app.inject({ method: "GET", url: feedPath });
    expect(getFeed.statusCode).toBe(200);
    expect(getFeed.body).toContain("SUMMARY:Busy");
    expect(getFeed.body).not.toContain("End-of-Month Book Salon");

    const revRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/calendar/feeds/${feedId}`,
      headers: { cookie: aliceCookie, origin: "http://localhost:5173" },
    });
    expect(revRes.statusCode).toBe(200);

    const afterRevoke = await app.inject({ method: "GET", url: feedPath });
    expect(afterRevoke.statusCode).toBe(404);
  });

  it("enforces Wishlist privacy redaction, strict D6 acquisition matching, and zero false ownership", async () => {
    // Member without SHELF_PUBLISH cannot publish a shared wishlist
    const deniedPublish = await app.inject({
      method: "POST",
      url: "/api/v1/wishlists",
      headers: {
        cookie: bobCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Unauthorized Shared List", visibility: "app" },
    });
    expect(deniedPublish.statusCode).toBe(403);

    const wlRes = await app.inject({
      method: "POST",
      url: "/api/v1/wishlists",
      headers: {
        cookie: aliceCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Shared Hardcover List",
        visibility: "app",
        shareNotesAndPrices: false,
      },
    });
    expect(wlRes.statusCode).toBe(201);
    const wishlistId = wlRes.json().data.id as string;

    const itemRes = await app.inject({
      method: "POST",
      url: "/api/v1/wishlist-items",
      headers: {
        cookie: aliceCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        wishlistId,
        targetKind: "work",
        subjectType: "book",
        subjectId: aliceBookId,
        titleSnapshot: "Alice Upcoming Book (Signed Hardcover)",
        acquisitionMedium: "physical",
        desiredFormat: "Signed Hardcover",
        targetPriceCents: 4500,
        currency: "USD",
        notes: "Gift secret note",
      },
    });
    expect(itemRes.statusCode).toBe(201);
    const itemId = itemRes.json().data.id as string;

    // Bob sees item on shared wishlist, but private notes & price are redacted
    const bobView = await app.inject({
      method: "GET",
      url: `/api/v1/wishlist-items?wishlistId=${wishlistId}`,
      headers: { cookie: bobCookie, origin: "http://localhost:5173" },
    });
    expect(bobView.statusCode).toBe(200);
    expect(bobView.json().data[0].notes).toBeNull();
    expect(bobView.json().data[0].targetPriceCents).toBeNull();

    // Strict D6 matching: acquiring digital EPUB does NOT match physical Signed Hardcover
    const digitalMatch = await app.inject({
      method: "GET",
      url: `/api/v1/wishlist-items/match?subjectType=book&subjectId=${aliceBookId}&medium=digital&format=EPUB`,
      headers: { cookie: aliceCookie, origin: "http://localhost:5173" },
    });
    expect(digitalMatch.json().data.matches).toHaveLength(0);

    // Physical Signed Hardcover DOES match
    const physMatch = await app.inject({
      method: "GET",
      url: `/api/v1/wishlist-items/match?subjectType=book&subjectId=${aliceBookId}&medium=physical&format=Signed+Hardcover`,
      headers: { cookie: aliceCookie, origin: "http://localhost:5173" },
    });
    expect(physMatch.json().data.matches).toHaveLength(1);

    // Bob cannot resolve Alice's wishlist item
    const bobAcquire = await app.inject({
      method: "POST",
      url: `/api/v1/wishlist-items/${itemId}/acquire`,
      headers: {
        cookie: bobCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { mode: "untracked" },
    });
    expect(bobAcquire.statusCode).toBe(403);

    // Alice marks acquired explicitly without creating physical copies
    const aliceAcquire = await app.inject({
      method: "POST",
      url: `/api/v1/wishlist-items/${itemId}/acquire`,
      headers: {
        cookie: aliceCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { mode: "untracked" },
    });
    expect(aliceAcquire.statusCode).toBe(200);
    expect(aliceAcquire.json().data.status).toBe("acquired");

    const holdings = await db
      .select()
      .from(schema.physicalHoldings)
      .where(eq(schema.physicalHoldings.userId, aliceId));
    expect(holdings).toHaveLength(0);
  });

  it("processes reminders with delivery-time target cancellation revalidation", async () => {
    const evRes = await app.inject({
      method: "POST",
      url: "/api/v1/calendar/personal-events",
      headers: {
        cookie: aliceCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        title: "Cancelled Reading Meetup",
        allDay: false,
        startsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        timezone: "UTC",
      },
    });
    const evId = evRes.json().data.id as string;

    const remRes = await app.inject({
      method: "POST",
      url: "/api/v1/reminders",
      headers: {
        cookie: aliceCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        targetKind: "personal_event",
        targetId: evId,
        offsetMinutes: 10,
        eventAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        titleSnapshot: "Cancelled Reading Meetup",
      },
    });
    expect(remRes.statusCode).toBe(201);

    // Delete underlying event before worker runs
    await app.inject({
      method: "DELETE",
      url: `/api/v1/calendar/personal-events/${evId}`,
      headers: { cookie: aliceCookie, origin: "http://localhost:5173" },
    });

    const sweep = await ctx.reminders.processDueReminders(new Date());
    expect(sweep.cancelled).toBeGreaterThanOrEqual(1);
    expect(sweep.fired).toBe(0);
  });
});
