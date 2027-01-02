import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { hash } from "@node-rs/argon2";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { buildApp } from "../src/server/http/app.js";
import { SubjectTaxonomyService } from "../src/server/modules/metadata/taxonomy-service.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

const DATABASE_URL = testDatabaseUrl();

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[idx] ?? 0;
}

describe("Module 19 — Stats & Unified Ratings Acceptance", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];

  let ownerId = "";
  let strangerId = "";
  let ownerHandle = "";
  let ownerCookie = "";
  let strangerCookie = "";

  const suffix = randomUUID().slice(0, 8);
  const jsonHeaders = (cookie: string) => ({
    cookie,
    origin: "http://localhost:5173",
    "content-type": "application/json",
  });

  async function login(email: string): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email, password: "password123" },
    });
    expect(res.statusCode).toBe(200);
    return res.headers["set-cookie"]?.toString() ?? "";
  }

  beforeAll(async () => {
    const setupPool = createPool(DATABASE_URL);
    const setupDb = createDb(setupPool);
    await migrate(setupDb, { migrationsFolder: "./drizzle" });
    await seed(setupDb);
    await setupPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;

    const passwordHash = await hash("password123");
    const userRole = await ctx.db.query.roles.findFirst({
      where: (r, { eq }) => eq(r.name, ROLE_NAMES.MEMBER),
    });
    expect(userRole).toBeDefined();

    ownerId = generateId();
    strangerId = generateId();
    ownerHandle = `m19owner_${suffix}`;

    await ctx.db.insert(schema.users).values([
      {
        id: ownerId,
        email: `m19-owner-${suffix}@feylore.test`,
        displayName: "M19 Owner",
        displayNameNormalized: "m19 owner",
        discriminator: "1901",
        profileHandle: ownerHandle,
        passwordHash,
      },
      {
        id: strangerId,
        email: `m19-stranger-${suffix}@feylore.test`,
        displayName: "M19 Stranger",
        displayNameNormalized: "m19 stranger",
        discriminator: "1902",
        profileHandle: `m19stranger_${suffix}`,
        passwordHash,
      },
    ]);

    await ctx.db.insert(schema.userRoles).values([
      { userId: ownerId, roleId: userRole!.id },
      { userId: strangerId, roleId: userRole!.id },
    ]);

    await ctx.db.insert(schema.userPreferences).values({
      userId: ownerId,
      timezone: "America/New_York",
    });

    ownerCookie = await login(`m19-owner-${suffix}@feylore.test`);
    strangerCookie = await login(`m19-stranger-${suffix}@feylore.test`);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it("validates populated migration 0037 preserving existing ratings into forward-only user_rating_events", async () => {
    const upgDb = `feylore_m19_upg_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const adminPool = createPool(DATABASE_URL);
    await adminPool.query(`CREATE DATABASE "${upgDb}"`);
    const upgUrl = new URL(DATABASE_URL);
    upgUrl.pathname = "/" + upgDb;
    const upgPool = createPool(upgUrl.toString());

    try {
      const journal = JSON.parse(
        await fs.readFile(path.resolve("drizzle/meta/_journal.json"), "utf8"),
      ) as { entries: Array<{ idx: number; tag: string }> };

      const preUserId = "11111111-1111-4111-8111-111111111919";
      const seededAt = "2025-11-15T12:00:00.000Z";
      let seededPre0037 = false;

      for (const entry of journal.entries) {
        if (entry.tag.startsWith("0037") && !seededPre0037) {
          seededPre0037 = true;
          await upgPool.query(
            `INSERT INTO users (id, email, display_name, display_name_normalized, discriminator, profile_handle, password_hash)
             VALUES ($1, 'pre_m19@feylore.test', 'Pre M19', 'pre m19', '1999', 'pre_m19', 'hash')`,
            [preUserId],
          );
          await upgPool.query(
            `INSERT INTO user_ratings (user_id, subject_type, subject_id, rating, canonical_score, source_scale, source_value, created_at, updated_at)
             VALUES ($1, 'book', 'b_pre19', 4.5, 90, '5_star_half', 4.5, $2, $2)`,
            [preUserId, seededAt],
          );
        }
        const sqlText = await fs.readFile(
          path.resolve("drizzle", `${entry.tag}.sql`),
          "utf8",
        );
        for (const stmt of sqlText.split("--> statement-breakpoint")) {
          const trimmed = stmt.trim();
          if (trimmed) await upgPool.query(trimmed);
        }
      }

      expect(seededPre0037).toBe(true);
      const events = await upgPool.query(
        "SELECT event_type, canonical_score, source_scale, source_value, recorded_at FROM user_rating_events WHERE user_id = $1 AND subject_id = 'b_pre19'",
        [preUserId],
      );
      expect(events.rows).toHaveLength(1);
      expect(events.rows[0].event_type).toBe("initial");
      expect(events.rows[0].canonical_score).toBe(90);
      expect(events.rows[0].source_scale).toBe("5_star_half");
      expect(new Date(events.rows[0].recorded_at).toISOString()).toBe(seededAt);
    } finally {
      await upgPool.end();
      await adminPool.query(`DROP DATABASE "${upgDb}" WITH (FORCE)`);
      await adminPool.end();
    }
  });

  it("supports D-3/D-4 unified rating modes, Fiction/Nonfiction CAWPILE presets, forward-only history, and independent experience attributes", async () => {
    const prefsRes = await app.inject({
      method: "GET",
      url: "/api/v1/account/rating-preferences",
      headers: { cookie: ownerCookie },
    });
    expect(prefsRes.statusCode).toBe(200);
    expect(prefsRes.json().data.moduleOverrides.music.mode).toBe("disabled");
    expect(prefsRes.json().data.moduleOverrides.podcasts.mode).toBe("disabled");
    expect(prefsRes.json().data.moduleOverrides.live_tv.mode).toBe("disabled");

    // Verify both Fiction and Nonfiction CAWPILE presets exist for books
    const tplRes = await app.inject({
      method: "GET",
      url: "/api/v1/rating-templates?moduleId=books",
      headers: { cookie: ownerCookie },
    });
    expect(tplRes.statusCode).toBe(200);
    const tplNames = (tplRes.json().data as Array<{ name: string }>).map(
      (t) => t.name,
    );
    expect(tplNames).toContain("Classic CAWPILE");
    expect(tplNames).toContain("Classic CAWPILE (Nonfiction)");

    const subjectId = `rb${suffix
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 4)
      .padEnd(4, "1")}`;

    // 1. Initial 10_point_whole rating
    const r1 = await app.inject({
      method: "PUT",
      url: `/api/v1/ratings/book/${subjectId}`,
      headers: jsonHeaders(ownerCookie),
      payload: { mode: "simple", scale: "10_point_whole", value: 8 },
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().data.userRating.canonicalScore).toBe(80);

    // 2. Re-rating with Classic CAWPILE (advanced)
    const cawpile = (
      tplRes.json().data as Array<{ id: string; name: string }>
    ).find((t) => t.name === "Classic CAWPILE")!;
    const r2 = await app.inject({
      method: "PUT",
      url: `/api/v1/ratings/book/${subjectId}`,
      headers: jsonHeaders(ownerCookie),
      payload: {
        mode: "advanced",
        templateId: cawpile.id,
        criteriaScores: {
          characters: 9,
          atmosphere: 8,
          writing: 9,
          plot: 8,
          intrigue: 9,
          logic: 8,
          enjoyment: 10,
        },
      },
    });
    expect(r2.statusCode).toBe(200);

    // 3. Changing user preferences must NOT create rating history events
    await app.inject({
      method: "PUT",
      url: "/api/v1/account/rating-preferences",
      headers: jsonHeaders(ownerCookie),
      payload: { mode: "simple", simpleScale: "10_point" },
    });

    const histRes = await app.inject({
      method: "GET",
      url: `/api/v1/ratings/book/${subjectId}/history`,
      headers: { cookie: ownerCookie },
    });
    expect(histRes.statusCode).toBe(200);
    const events = histRes.json().data as Array<{ eventType: string }>;
    expect(events.map((e) => e.eventType)).toEqual(["re_rating", "initial"]);

    // 4. Independent descriptive experience attributes do NOT mutate numerical rating
    const attrRes = await app.inject({
      method: "PUT",
      url: `/api/v1/ratings/book/${subjectId}/experience-attributes`,
      headers: jsonHeaders(ownerCookie),
      payload: {
        attributes: [
          {
            key: "spice",
            label: "Spice Level",
            valueNumber: 2,
            scaleMax: 5,
          },
          {
            key: "pacing",
            label: "Pacing",
            valueText: "Brisk",
          },
        ],
      },
    });
    expect(attrRes.statusCode).toBe(200);
    expect(attrRes.json().data).toHaveLength(2);
  });

  it("returns current-month default stats, streaks, domain insights, drill-downs, collection ownership, recaps, and enforces privacy", async () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    const prevMonthDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 18, 0, 0),
    );
    const book1 = `b1${suffix.slice(0, 4)}`;
    const book2 = `b2${suffix.slice(0, 4)}`;
    const ch1 = `ch${suffix.slice(0, 4)}`;

    await ctx.db.insert(schema.books).values([
      {
        id: book1,
        slug: `m19-b1-${suffix}`,
        slugStatus: "canonical",
        title: "Nordic Stars",
      },
      {
        id: book2,
        slug: `m19-b2-${suffix}`,
        slugStatus: "canonical",
        title: "Unconsumed Owned Book",
      },
    ]);

    await ctx.db.insert(schema.libraryMemberships).values([
      { userId: ownerId, targetType: "book", targetId: book1 },
      { userId: ownerId, targetType: "book", targetId: book2 },
    ]);

    const tax = new SubjectTaxonomyService(ctx.db);
    await tax.setSubjectCountries("book", book1, [
      { countryCode: "IS", countryName: "Iceland", provenance: "user" },
    ]);
    await tax.addSubjectTerms("book", book1, [
      { kind: "mood", name: "Reflective", provenance: "user" },
      { kind: "theme", name: "Myth", provenance: "user" },
    ]);

    // 2-day streak (yesterday + today) + repeat occurrence + Live TV session + private session
    await ctx.db.insert(schema.consumptionOccurrences).values([
      {
        id: generateId(),
        userId: ownerId,
        workType: "book",
        workId: book1,
        occurrenceNumber: 1,
        status: "completed",
        completedAt: prevMonthDay,
        provenance: "observed",
        sourceType: "feylore",
      },
      {
        id: generateId(),
        userId: ownerId,
        workType: "book",
        workId: book1,
        occurrenceNumber: 2,
        status: "completed",
        completedAt: now,
        provenance: "observed",
        sourceType: "feylore",
      },
    ]);

    await ctx.db.insert(schema.consumptionSessions).values([
      {
        id: generateId(),
        userId: ownerId,
        mediaType: "live_tv",
        workType: "feylore_channel",
        workId: ch1,
        startedAt: yesterday,
        endedAt: now,
        activeDurationSeconds: 1800,
        visibility: "app",
      },
      {
        id: generateId(),
        userId: ownerId,
        mediaType: "movies",
        workType: "movie",
        workId: `priv_${suffix}`,
        startedAt: yesterday,
        endedAt: now,
        activeDurationSeconds: 3600,
        visibility: "private",
      },
    ]);

    // Default stats (current month in America/New_York: only Jan 2027 event)
    const defaultStatsRes = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats`,
      headers: { cookie: ownerCookie },
    });
    expect(defaultStatsRes.statusCode).toBe(200);
    expect(defaultStatsRes.json().data.timezone).toBe("America/New_York");
    expect(defaultStatsRes.json().data.headline.totalCompleted).toBe(1);

    // Explicit range covering previous month + current month
    const rangeFrom = new Date(prevMonthDay.getTime() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    const rangeTo = new Date(now.getTime() + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const statsRes = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats?from=${rangeFrom}&to=${rangeTo}`,
      headers: { cookie: ownerCookie },
    });
    expect(statsRes.statusCode).toBe(200);
    const body = statsRes.json().data;
    expect(body.timezone).toBe("America/New_York");
    expect(body.headline.totalCompleted).toBe(2);
    expect(body.streaks.currentOverallStreak).toBeGreaterThanOrEqual(2);
    expect(body.repeatSummary).toEqual({ originalCount: 1, repeatCount: 1 });
    expect(body.domainDetails.liveTvSeconds).toBe(1800);
    expect(body.domainDetails.countries[0].name).toBe("Iceland");
    expect(body.domainDetails.moods[0].name).toBe("Reflective");
    expect(body.cawpileDimensions.length).toBeGreaterThanOrEqual(7);
    expect(body.insights.length).toBeGreaterThan(0);

    // Repeat filter + Drill-down
    const drillRes = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats/works?consumptionKind=repeat&country=Iceland`,
      headers: { cookie: ownerCookie },
    });
    expect(drillRes.statusCode).toBe(200);
    expect(drillRes.json().data.total).toBe(1);
    expect(drillRes.json().data.items[0].title).toBe("Nordic Stars");
    expect(drillRes.json().data.items[0].isRepeat).toBe(true);

    // Collection ownership vs consumption
    const colRes = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats/collection`,
      headers: { cookie: ownerCookie },
    });
    expect(colRes.statusCode).toBe(200);
    expect(colRes.json().data.totalWorks).toBe(2);
    expect(colRes.json().data.byDomain[0].unconsumedCount).toBe(1);

    // Recap
    const recapRes = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats/recap?from=${rangeFrom}&to=${rangeTo}`,
      headers: { cookie: ownerCookie },
    });
    expect(recapRes.statusCode).toBe(200);
    expect(recapRes.json().data.totalCompleted).toBe(2);
    expect(recapRes.json().data.previousPeriod).not.toBeNull();

    // Non-owner privacy: stranger must NOT see private movie session
    const strangerStats = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats`,
      headers: { cookie: strangerCookie },
    });
    expect(strangerStats.statusCode).toBe(200);
    const strangerDomains = (
      strangerStats.json().data.media as Array<{ mediaType: string }>
    ).map((m) => m.mediaType);
    expect(strangerDomains).not.toContain("movies");
  });

  it("meets < 200 ms p95 on Stats and Drill-down APIs", async () => {
    const statsTimes: number[] = [];
    const drillTimes: number[] = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      const sRes = await app.inject({
        method: "GET",
        url: `/api/v1/u/${ownerHandle}/stats`,
        headers: { cookie: ownerCookie },
      });
      statsTimes.push(performance.now() - t0);
      expect(sRes.statusCode).toBe(200);

      const t1 = performance.now();
      const dRes = await app.inject({
        method: "GET",
        url: `/api/v1/u/${ownerHandle}/stats/works`,
        headers: { cookie: ownerCookie },
      });
      drillTimes.push(performance.now() - t1);
      expect(dRes.statusCode).toBe(200);
    }
    const statsP95 = percentile(statsTimes, 95);
    const drillP95 = percentile(drillTimes, 95);
    console.log(
      `[m19-perf] stats p95=${statsP95.toFixed(1)}ms, drilldown p95=${drillP95.toFixed(1)}ms`,
    );
    expect(statsP95).toBeLessThan(200);
    expect(drillP95).toBeLessThan(200);
  });

  it("persists valid Home layout with feylore.stats.summary without triggering incompatible state", async () => {
    const putRes = await app.inject({
      method: "PUT",
      url: "/api/v1/home/layout",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        layout: {
          contractVersion: 1,
          surface: "home",
          items: [
            {
              id: "stats-summary",
              definitionId: "feylore.stats.summary",
              x: 0,
              y: 0,
              w: 6,
              h: 4,
            },
          ],
        },
      },
    });
    expect(putRes.statusCode).toBe(200);

    const getRes = await app.inject({
      method: "GET",
      url: "/api/v1/home/layout",
      headers: { cookie: ownerCookie },
    });
    expect(getRes.statusCode).toBe(200);
    const body = getRes.json().data;
    expect(body.storage).toBe("valid");
    expect(body.source).toBe("server");
    expect(
      body.layout.items.some(
        (item: { definitionId: string }) =>
          item.definitionId === "feylore.stats.summary",
      ),
    ).toBe(true);
  });

  it("maintains SQL rollup parity above 2000 sessions for timeOfDay, duration, and live_tv filtering", async () => {
    const parityUserId = generateId();
    const parityHandle = `parity_${randomUUID().slice(0, 6)}`;
    const parityEmail = `${parityHandle}@example.test`;
    const passwordHash = await hash("password123");
    await ctx.db.insert(schema.users).values({
      id: parityUserId,
      email: parityEmail,
      displayName: "Parity User",
      displayNameNormalized: "parity user",
      discriminator: "1902",
      profileHandle: parityHandle,
      passwordHash,
    });
    const memberRole = await ctx.db.query.roles.findFirst({
      where: (r, { eq }) => eq(r.name, ROLE_NAMES.MEMBER),
    });
    if (memberRole) {
      await ctx.db.insert(schema.userRoles).values({
        userId: parityUserId,
        roleId: memberRole.id,
      });
    }
    const parityCookie = await login(parityEmail);

    // Insert 2005 sessions across 2 distinct UTC hours (00:00 and 16:00) on 2024-03-10..2024-03-11
    // plus 1 live_tv session without underlyingWorkId (included for owner) and 1 with underlyingWorkId (excluded).
    const trackId = generateId();
    const rows: Array<typeof schema.consumptionSessions.$inferInsert> = [];
    for (let i = 0; i < 2005; i++) {
      const hour = i % 2 === 0 ? 1 : 17; // 00:xx and 16:xx 4-hour blocks
      const day = i % 3 === 0 ? "2024-03-10" : "2024-03-11";
      const startedAt = new Date(
        `${day}T${String(hour).padStart(2, "0")}:15:00.000Z`,
      );
      rows.push({
        id: generateId(),
        userId: parityUserId,
        mediaType: "music",
        workType: "track",
        workId: trackId,
        sourceApp: "web",
        startedAt,
        endedAt: new Date(startedAt.getTime() + 60_000),
        activeDurationSeconds: 60,
        intervalPrecision: "aggregate_only",
        visibility: "private",
      });
    }
    // Live TV without underlyingWorkId (should count)
    rows.push({
      id: generateId(),
      userId: parityUserId,
      mediaType: "live_tv",
      workType: "channel",
      workId: generateId(),
      sourceApp: "web",
      startedAt: new Date("2024-03-12T08:15:00.000Z"),
      endedAt: new Date("2024-03-12T08:25:00.000Z"),
      activeDurationSeconds: 600,
      intervalPrecision: "aggregate_only",
      visibility: "private",
    });
    // Live TV WITH underlyingWorkId (should be excluded to avoid double counting)
    rows.push({
      id: generateId(),
      userId: parityUserId,
      mediaType: "live_tv",
      workType: "channel",
      workId: generateId(),
      sourceApp: "web",
      startedAt: new Date("2024-03-12T09:15:00.000Z"),
      endedAt: new Date("2024-03-12T09:25:00.000Z"),
      activeDurationSeconds: 600,
      domainMetadataJson: { underlyingWorkId: generateId() },
      intervalPrecision: "aggregate_only",
      visibility: "private",
    });
    await ctx.db.insert(schema.consumptionSessions).values(rows);

    const res = await app.inject({
      method: "GET",
      url: `/api/v1/u/${parityHandle}/stats?from=2024-03-01&to=2024-03-31`,
      headers: { cookie: parityCookie },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    // 2005 * 60 + 600 = 120,900 seconds (excluded live_tv not counted)
    expect(data.headline.readingSeconds).toBe(2005 * 60 + 600);
    const timeOfDay = data.timeOfDay as Array<{
      dayOfWeek: number;
      hourBlock: number;
      count: number;
      seconds: number;
    }>;
    const totalTodCount = timeOfDay.reduce((s, c) => s + c.count, 0);
    const totalTodSeconds = timeOfDay.reduce((s, c) => s + c.seconds, 0);
    expect(totalTodCount).toBe(2006);
    expect(totalTodSeconds).toBe(2005 * 60 + 600);
    // Verify sessions were NOT lumped into 12:00 UTC block
    const block12Count = timeOfDay
      .filter((c) => c.hourBlock === 12)
      .reduce((s, c) => s + c.count, 0);
    expect(block12Count).toBe(0);
    expect(data.domainDetails?.liveTvSeconds).toBe(600);
  });
});
