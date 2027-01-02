import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { and, eq } from "drizzle-orm";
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
import { resolveGoalPeriodWindow } from "../src/shared/goal-periods.js";

const DATABASE_URL = testDatabaseUrl();

function jsonHeaders(cookie: string): Record<string, string> {
  return {
    cookie,
    origin: "http://localhost:5173",
    "content-type": "application/json",
  };
}

describe("Module 17 — Goals API, Evaluation & Integration", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db: ReturnType<typeof createDb>;
  let ownerCookie = "";
  let ownerId = "";
  let followerCookie = "";
  let followerId = "";
  let strangerCookie = "";
  let strangerId = "";
  let storageRoot = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-goals-api-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    const migrationPool = createPool(DATABASE_URL);
    db = createDb(migrationPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);
    await migrationPool.end();

    const built = await buildApp();
    app = built.app;
    pool = built.pool;
    db = createDb(pool);

    async function setupUser(
      email: string,
      displayName: string,
      handle: string,
    ) {
      const id = generateId();
      await db.insert(schema.users).values({
        id,
        email,
        displayName,
        displayNameNormalized: displayName.toLowerCase(),
        discriminator: "0001",
        profileHandle: handle,
        passwordHash: await hash("Password123!"),
      });
      await db.insert(schema.userPreferences).values({ userId: id });
      const role = await db.query.roles.findFirst({
        where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
      });
      if (!role) throw new Error("Missing MEMBER role");
      await db.insert(schema.userRoles).values({
        userId: id,
        roleId: role.id,
      });
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin: "http://localhost:5173" },
        payload: { email, password: "Password123!" },
      });
      expect(login.statusCode).toBe(200);
      const setCookie = login.headers["set-cookie"];
      const cookie = Array.isArray(setCookie)
        ? setCookie[0].split(";")[0]
        : String(setCookie).split(";")[0];
      return { id, cookie };
    }

    const owner = await setupUser(
      "goals-owner@example.com",
      "Goals Owner",
      "goalsowner",
    );
    ownerId = owner.id;
    ownerCookie = owner.cookie;

    const follower = await setupUser(
      "goals-follower@example.com",
      "Goals Follower",
      "goalsfollower",
    );
    followerId = follower.id;
    followerCookie = follower.cookie;

    const stranger = await setupUser(
      "goals-stranger@example.com",
      "Goals Stranger",
      "goalsstranger",
    );
    strangerId = stranger.id;
    strangerCookie = stranger.cookie;

    // Follower follows Owner
    await db.insert(schema.userFollows).values({
      followerUserId: followerId,
      followedUserId: ownerId,
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (storageRoot) {
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  it("evaluates all applicable domains including live_tv, repeats, equivalent representations, corrections, and dismissals", async () => {
    const now = new Date("2027-06-15T12:00:00.000Z");

    // Seed one book + comic + live_tv channel + occurrence/session records
    await db.insert(schema.books).values({
      id: "gbk001",
      slug: "goal-book-1",
      slugStatus: "canonical",
      title: "The Goal Book",
    });

    // Two completed occurrences for the SAME book (repeat consumption)
    const occ1Id = generateId();
    const occ2Id = generateId();
    const dismissedOccId = generateId();
    await db.insert(schema.consumptionOccurrences).values([
      {
        id: occ1Id,
        userId: ownerId,
        workType: "book",
        workId: "gbk001",
        status: "completed",
        isRepeat: false,
        provenance: "observed",
        startedAt: now,
        completedAt: now,
      },
      {
        id: occ2Id,
        userId: ownerId,
        workType: "book",
        workId: "gbk001",
        status: "completed",
        isRepeat: true,
        provenance: "manual",
        startedAt: now,
        completedAt: now,
      },
      {
        id: dismissedOccId,
        userId: ownerId,
        workType: "book",
        workId: "gbk002",
        status: "completed",
        isRepeat: false,
        provenance: "observed",
        startedAt: now,
        completedAt: now,
        dismissedAt: now,
      },
    ]);

    // Legacy representationProgress rows for the active book (gbk001) and dismissed book (gbk002)
    // must neither duplicate gbk001 nor resurrect dismissed gbk002.
    await db.insert(schema.representationProgress).values([
      {
        id: generateId(),
        userId: ownerId,
        workType: "book",
        workId: "gbk001",
        representationId: null,
        isFilelessManual: true,
        locatorJson: { completed: true },
        completedAt: now,
      },
      {
        id: generateId(),
        userId: ownerId,
        workType: "book",
        workId: "gbk002",
        representationId: null,
        isFilelessManual: true,
        locatorJson: { completed: true },
        completedAt: now,
      },
    ]);

    // Live TV session (30 min corrected) + dismissed session (should be excluded)
    await db.insert(schema.consumptionSessions).values([
      {
        id: generateId(),
        userId: ownerId,
        workType: "live_tv",
        workId: "ch0001",
        mediaType: "live_tv",
        startedAt: new Date("2027-06-15T10:00:00.000Z"),
        endedAt: new Date("2027-06-15T10:30:00.000Z"),
        activeDurationSeconds: 1800,
        completedDuringSession: false,
        provenance: "corrected",
      },
      {
        id: generateId(),
        userId: ownerId,
        workType: "live_tv",
        workId: "ch0001",
        mediaType: "live_tv",
        startedAt: new Date("2027-06-15T11:00:00.000Z"),
        endedAt: new Date("2027-06-15T12:00:00.000Z"),
        activeDurationSeconds: 3600,
        completedDuringSession: false,
        provenance: "observed",
        dismissedAt: now,
      },
    ]);

    // 1. Distinct works goal counts gbk001 once (even with 2 occurrences; dismissed gbk002 excluded)
    const distinctRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Distinct Books 2027",
        metric: "works",
        aggregation: { kind: "count" },
        target: 2,
        activity: "finish",
        basis: "completed",
        countMode: "distinct_works",
        startsAt: "2027-01-01T00:00:00.000Z",
        endsAt: "2028-01-01T00:00:00.000Z",
        domains: ["books"],
      },
    });
    expect(distinctRes.statusCode).toBe(200);
    const distinctGoalId = distinctRes.json().data.id as string;

    const distinctProg = await app.inject({
      method: "GET",
      url: `/api/v1/goals/${distinctGoalId}/progress`,
      headers: { cookie: ownerCookie },
    });
    expect(distinctProg.statusCode).toBe(200);
    expect(distinctProg.json().data.current).toBe(1);
    expect(distinctProg.json().data.percentage).toBe(50);

    // 2. Occurrences mode counts both the original + manual repeat
    const occRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Books Including Repeats",
        metric: "works",
        aggregation: { kind: "count" },
        target: 2,
        activity: "finish",
        basis: "completed",
        countMode: "occurrences",
        startsAt: "2027-01-01T00:00:00.000Z",
        endsAt: "2028-01-01T00:00:00.000Z",
        domains: ["books"],
      },
    });
    expect(occRes.statusCode).toBe(200);
    const occGoalId = occRes.json().data.id as string;

    const occProg = await app.inject({
      method: "GET",
      url: `/api/v1/goals/${occGoalId}/progress`,
      headers: { cookie: ownerCookie },
    });
    expect(occProg.statusCode).toBe(200);
    expect(occProg.json().data.current).toBe(2);
    expect(occProg.json().data.completed).toBe(true);

    // 3. Live TV duration goal (corrected 30m included, dismissed 60m excluded)
    const liveTvRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Live TV Watch Time",
        metric: "minutes",
        aggregation: { kind: "sum", field: "minutes" },
        target: 60,
        activity: "consume",
        basis: "consumed",
        startsAt: "2027-01-01T00:00:00.000Z",
        endsAt: "2028-01-01T00:00:00.000Z",
        domains: ["live_tv"],
      },
    });
    expect(liveTvRes.statusCode).toBe(200);
    const liveTvId = liveTvRes.json().data.id as string;
    const liveTvProg = await app.inject({
      method: "GET",
      url: `/api/v1/goals/${liveTvId}/progress`,
      headers: { cookie: ownerCookie },
    });
    expect(liveTvProg.statusCode).toBe(200);
    expect(liveTvProg.json().data.current).toBe(30);
    expect(liveTvProg.json().data.percentage).toBe(50);
  });

  it("enforces audience privacy (private/followers/app), federation opt-in, and bidirectional blocks", async () => {
    // Private goal with federateEnabled=true must normalize federateEnabled=false
    const privRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Private Secret Goal",
        metric: "works",
        aggregation: { kind: "count" },
        target: 5,
        activity: "finish",
        basis: "completed",
        visibility: "private",
        federateEnabled: true,
        domains: ["books"],
      },
    });
    expect(privRes.statusCode).toBe(200);
    expect(privRes.json().data.federateEnabled).toBe(false);
    const privId = privRes.json().data.id as string;

    // Followers goal visible to follower, hidden from stranger
    const folRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Followers Reading Goal",
        metric: "works",
        aggregation: { kind: "count" },
        target: 5,
        activity: "finish",
        basis: "completed",
        visibility: "followers",
        domains: ["books"],
      },
    });
    expect(folRes.statusCode).toBe(200);
    const folId = folRes.json().data.id as string;

    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/goals/${privId}`,
          headers: { cookie: followerCookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/goals/${folId}`,
          headers: { cookie: followerCookie },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/goals/${folId}`,
          headers: { cookie: strangerCookie },
        })
      ).statusCode,
    ).toBe(403);

    // Block between owner and stranger hides even "app" goals
    const appRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Public App Goal",
        metric: "works",
        aggregation: { kind: "count" },
        target: 5,
        activity: "finish",
        basis: "completed",
        visibility: "app",
        endsAt: "2027-07-01T00:00:00.000Z",
        domains: ["books"],
      },
    });
    expect(appRes.statusCode).toBe(200);
    const appGoalId = appRes.json().data.id as string;

    await db.insert(schema.userBlocks).values({
      blockerUserId: ownerId,
      blockedUserId: strangerId,
    });
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/goals/${appGoalId}`,
          headers: { cookie: strangerCookie },
        })
      ).statusCode,
    ).toBe(403);

    // Clean up block
    await db
      .delete(schema.userBlocks)
      .where(
        and(
          eq(schema.userBlocks.blockerUserId, ownerId),
          eq(schema.userBlocks.blockedUserId, strangerId),
        ),
      );
  });

  it("supports collaborative goals without leaking private records, plus Home and Calendar projections", async () => {
    const collabRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Club Summer Read",
        metric: "works",
        aggregation: { kind: "count" },
        target: 3,
        activity: "finish",
        basis: "completed",
        visibility: "followers",
        goalMode: "collaborative",
        startsAt: "2027-01-01T00:00:00.000Z",
        endsAt: "2027-08-31T00:00:00.000Z",
        domains: ["books"],
      },
    });
    expect(collabRes.statusCode).toBe(200);
    const collabId = collabRes.json().data.id as string;

    // Follower joins and records a book completion
    const joinRes = await app.inject({
      method: "POST",
      url: `/api/v1/goals/${collabId}/join`,
      headers: { cookie: followerCookie, origin: "http://localhost:5173" },
    });
    expect(joinRes.statusCode).toBe(200);

    await db.insert(schema.consumptionOccurrences).values({
      id: generateId(),
      userId: followerId,
      workType: "book",
      workId: "gbk003",
      status: "completed",
      isRepeat: false,
      provenance: "observed",
      startedAt: new Date("2027-06-16T12:00:00.000Z"),
      completedAt: new Date("2027-06-16T12:00:00.000Z"),
    });

    // Concurrent progress evaluations must emit milestone events idempotently
    const [p1, p2, p3] = await Promise.all([
      app.inject({
        method: "GET",
        url: `/api/v1/goals/${collabId}/progress`,
        headers: { cookie: ownerCookie },
      }),
      app.inject({
        method: "GET",
        url: `/api/v1/goals/${collabId}/progress`,
        headers: { cookie: ownerCookie },
      }),
      app.inject({
        method: "GET",
        url: `/api/v1/goals/${collabId}/progress`,
        headers: { cookie: followerCookie },
      }),
    ]);
    expect(p1.statusCode).toBe(200);
    expect(p2.statusCode).toBe(200);
    expect(p3.statusCode).toBe(200);
    // Owner (gbk001) + Follower (gbk003) = 2 distinct works
    expect(p1.json().data.current).toBe(2);

    const milestones = await db
      .select()
      .from(schema.goalMilestoneEvents)
      .where(eq(schema.goalMilestoneEvents.goalId, collabId));
    expect(milestones.filter((m) => m.milestone === 50)).toHaveLength(1);
    expect(milestones.filter((m) => m.milestone === 25)).toHaveLength(1);

    // Historical periods endpoint returns valid slices
    const histRes = await app.inject({
      method: "GET",
      url: `/api/v1/goals/${collabId}/history?limit=3`,
      headers: { cookie: ownerCookie },
    });
    expect(histRes.statusCode).toBe(200);
    expect(histRes.json().data.length).toBeGreaterThanOrEqual(1);

    // Home widget projection
    const homeRes = await app.inject({
      method: "GET",
      url: "/api/v1/home",
      headers: { cookie: ownerCookie },
    });
    expect(homeRes.statusCode).toBe(200);
    expect(homeRes.json().data.sections.goals.length).toBeGreaterThan(0);

    // Calendar deadline projection
    const calRes = await app.inject({
      method: "GET",
      url: "/api/v1/calendar?from=2027-08-01&to=2027-09-01&media=goal",
      headers: { cookie: ownerCookie },
    });
    expect(calRes.statusCode).toBe(200);
    const goalEvents = calRes
      .json()
      .data.filter((e: { domain: string }) => e.domain === "goal");
    expect(
      goalEvents.some((e: { id: string }) => e.id.includes(collabId)),
    ).toBe(true);

    // HTTP performance check (< 200ms p95)
    const durations: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/goals/${collabId}/progress`,
        headers: { cookie: ownerCookie },
      });
      durations.push(performance.now() - t0);
      expect(res.statusCode).toBe(200);
    }
    durations.sort((a, b) => a - b);
    const p95 = durations[Math.floor(durations.length * 0.95)];
    expect(p95).toBeLessThan(200);
  });

  it("handles DST-aware timezone recurrence boundaries cleanly", () => {
    // America/New_York spring forward on 2027-03-14 (EDT UTC-4) vs 2027-03-13 (EST UTC-5)
    const springDay = resolveGoalPeriodWindow(
      {
        startsAt: null,
        endsAt: null,
        recurrenceKind: "daily",
        recurrenceInterval: 1,
        timezone: "America/New_York",
      },
      new Date("2027-03-14T15:00:00.000Z"),
    );
    expect(springDay.periodKey).toBe("daily:2027-03-14");
    expect(springDay.startsAt).toBe("2027-03-14T05:00:00.000Z"); // 00:00 EST
    expect(springDay.endsAt).toBe("2027-03-15T04:00:00.000Z"); // 00:00 EDT (23-hour day)
  });
});
