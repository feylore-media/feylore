import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { testDatabaseUrl } from "./helpers/test-database.js";
import { buildApp } from "../src/server/http/app.js";
import { createDb, createPool } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { PERMISSIONS, ROLE_NAMES } from "../src/shared/permissions.js";
import {
  calculateWeightedCanonicalScore,
  upsertSimpleRatingSchema,
} from "../src/shared/user-ratings.js";
import { evaluateCandidate } from "../src/shared/goal-evaluation.js";
import { ConsumptionCandidateService } from "../src/server/modules/consumption/candidate-service.js";
import {
  BINGO_STYLE_REGISTRY,
  QUEST_STYLE_REGISTRY,
} from "../src/shared/challenges.js";

const DATABASE_URL = testDatabaseUrl();

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx] ?? 0;
}

describe("Wave 0 — Shared Foundation Acceptance (Migrations, Privacy, Authz, Canonical Stats & p95)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];

  let ownerId = "";
  let memberId = "";
  let followerId = "";
  let blockedId = "";
  let participantOnlyId = "";

  let ownerCookie = "";
  let memberCookie = "";
  let followerCookie = "";
  let blockedCookie = "";
  let participantOnlyCookie = "";
  let adminCookie = "";

  const suffix = randomUUID().slice(0, 8);
  const ownerHandle = `w0owner${suffix}`;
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
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-wave0-"),
    );

    const setupPool = createPool(DATABASE_URL);
    const db = createDb(setupPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const pw = await hash("password123");
    const mkUser = async (
      email: string,
      handle: string,
      displayName: string,
      roleName: string | null,
    ) => {
      const id = generateId();
      await db.insert(schema.users).values({
        id,
        email,
        displayName,
        displayNameNormalized: displayName.toLowerCase(),
        discriminator: String(Math.floor(1000 + Math.random() * 8999)),
        profileHandle: handle,
        profileVisibility: "app",
        passwordHash: pw,
      });
      await db.insert(schema.profileHandleClaims).values({
        handle,
        claimantUserId: id,
        isActive: true,
      });
      await db.insert(schema.userPreferences).values({
        userId: id,
        timezone: "America/Los_Angeles",
        settingsJson: {
          statsVisibility: "app",
          ratingsVisibility: "app",
          historyVisibility: "app",
        },
      });
      if (roleName) {
        const role = await db.query.roles.findFirst({
          where: eq(schema.roles.name, roleName),
        });
        if (role) {
          await db
            .insert(schema.userRoles)
            .values({ userId: id, roleId: role.id });
        }
      }
      return id;
    };

    ownerId = await mkUser(
      `w0-owner-${suffix}@test.local`,
      ownerHandle,
      `W0 Owner ${suffix}`,
      ROLE_NAMES.MEMBER,
    );
    memberId = await mkUser(
      `w0-member-${suffix}@test.local`,
      `w0member${suffix}`,
      `W0 Member ${suffix}`,
      ROLE_NAMES.MEMBER,
    );
    followerId = await mkUser(
      `w0-follower-${suffix}@test.local`,
      `w0follower${suffix}`,
      `W0 Follower ${suffix}`,
      ROLE_NAMES.MEMBER,
    );
    blockedId = await mkUser(
      `w0-blocked-${suffix}@test.local`,
      `w0blocked${suffix}`,
      `W0 Blocked ${suffix}`,
      ROLE_NAMES.MEMBER,
    );
    await mkUser(
      `w0-admin-${suffix}@test.local`,
      `w0admin${suffix}`,
      `W0 Admin ${suffix}`,
      ROLE_NAMES.ADMIN,
    );
    participantOnlyId = await mkUser(
      `w0-part-${suffix}@test.local`,
      `w0part${suffix}`,
      `W0 Participant ${suffix}`,
      null,
    );

    // Custom minimal role holding ONLY challenges.read (no goals.write, no challenges.write, no admin)
    const partRoleId = generateId();
    await db.insert(schema.roles).values({
      id: partRoleId,
      name: `w0-challenger-${suffix}`,
      description: "Challenge participant only",
    });
    const challReadPerm = await db.query.permissions.findFirst({
      where: eq(schema.permissions.key, PERMISSIONS.CHALLENGES_READ),
    });
    expect(challReadPerm).toBeTruthy();
    await db.insert(schema.rolePermissions).values({
      roleId: partRoleId,
      permissionId: challReadPerm!.id,
    });
    await db.insert(schema.userRoles).values({
      userId: participantOnlyId,
      roleId: partRoleId,
    });

    // Establish follower and block relationships
    await db.insert(schema.userFollows).values({
      followerUserId: followerId,
      followedUserId: ownerId,
    });
    await db.insert(schema.userBlocks).values({
      blockerUserId: ownerId,
      blockedUserId: blockedId,
    });

    await setupPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;

    ownerCookie = await login(`w0-owner-${suffix}@test.local`);
    memberCookie = await login(`w0-member-${suffix}@test.local`);
    followerCookie = await login(`w0-follower-${suffix}@test.local`);
    blockedCookie = await login(`w0-blocked-${suffix}@test.local`);
    participantOnlyCookie = await login(`w0-part-${suffix}@test.local`);
    adminCookie = await login(`w0-admin-${suffix}@test.local`);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("populated upgrade migration 0035 preserves legacy user_stat_facts completions/plays, migrates domain_metadata_json, normalizes show ratings, and drops user_stat_facts", async () => {
    const upgradeDbName = `feylore_w0_upg_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const adminUrl = process.env.FEYLORE_TEST_ADMIN_URL ?? DATABASE_URL;
    const adminPool = createPool(adminUrl);
    await adminPool.query(`CREATE DATABASE "${upgradeDbName}"`);

    const upgUrl = new URL(adminUrl);
    upgUrl.pathname = "/" + upgradeDbName;
    const upgPool = createPool(upgUrl.toString());

    try {
      // Apply migrations 0000..0034 manually to simulate a pre-Wave-0 populated database
      const journal = JSON.parse(
        await fs.readFile(path.resolve("drizzle/meta/_journal.json"), "utf8"),
      ) as { entries: Array<{ idx: number; tag: string }> };

      for (const entry of journal.entries) {
        if (entry.idx >= 35) break;
        const sqlText = await fs.readFile(
          path.resolve("drizzle", `${entry.tag}.sql`),
          "utf8",
        );
        for (const stmt of sqlText.split("--> statement-breakpoint")) {
          const trimmed = stmt.trim();
          if (trimmed) await upgPool.query(trimmed);
        }
      }

      // Seed legacy rows in pre-Wave-0 DB
      const uId = generateId();
      const bookId = generateId();
      const showId = generateId();
      const trackId = generateId();
      const sessId = generateId();
      const dismissedBookId = generateId();
      const existingBookId = generateId();
      const dismissedPlayTrackId = generateId();
      const chalId = generateId();

      await upgPool.query(
        `INSERT INTO users(id, email, display_name, display_name_normalized, discriminator, profile_handle, password_hash)
         VALUES ($1, 'upg@test.local', 'Upg', 'upg', '1111', 'upghandle', 'hash')`,
        [uId],
      );
      await upgPool.query(
        `INSERT INTO consumption_occurrences(id, user_id, work_type, work_id, status, completed_at, dismissed_at, provenance, source_type)
         VALUES
           ($1, $2, 'book', $3, 'completed', '2026-03-10T12:00:00Z', '2026-03-11T12:00:00Z', 'observed', 'feylore'),
           ($4, $2, 'book', $5, 'completed', '2026-03-12T12:00:00Z', NULL, 'observed', 'feylore')`,
        [generateId(), uId, dismissedBookId, generateId(), existingBookId],
      );
      await upgPool.query(
        `INSERT INTO consumption_sessions(id, user_id, media_type, work_type, work_id, status, started_at, ended_at, dismissed_at)
         VALUES ($1, $2, 'music', 'track', $3, 'ended', '2026-04-04T12:00:00Z', '2026-04-04T12:05:00Z', '2026-04-04T12:10:00Z')`,
        [generateId(), uId, dismissedPlayTrackId],
      );
      await upgPool.query(
        `INSERT INTO user_stat_facts(id, user_id, kind, media_type, subject_type, subject_id, occurred_at, value, unit, snapshot, visibility, source, source_key)
         VALUES
           ($1, $2, 'completed', 'books', 'book', $3, '2026-04-01T12:00:00Z', 1, 'count', '{"title":"Legacy Book"}'::jsonb, 'private', 'reading', 'book:' || $3),
           ($4, $2, 'play', 'music', 'track', $5, '2026-04-02T12:00:00Z', 1, 'plays', '{"title":"Legacy Track"}'::jsonb, 'private', 'playback', 'play-1'),
           ($6, $2, 'completed', 'books', 'book', $7, '2026-03-10T12:00:00Z', 1, 'count', '{"title":"Dismissed Book"}'::jsonb, 'private', 'reading', 'book:' || $7),
           ($8, $2, 'completed', 'books', 'book', $9, '2026-03-12T12:00:00Z', 1, 'count', '{"title":"Existing Book"}'::jsonb, 'private', 'reading', 'book:' || $9),
           ($10, $2, 'play', 'music', 'track', $11, '2026-04-04T12:02:00Z', 1, 'plays', '{"title":"Dismissed Play"}'::jsonb, 'private', 'playback', 'play-dismissed')`,
        [
          generateId(),
          uId,
          bookId,
          generateId(),
          trackId,
          generateId(),
          dismissedBookId,
          generateId(),
          existingBookId,
          generateId(),
          dismissedPlayTrackId,
        ],
      );
      await upgPool.query(
        `INSERT INTO user_ratings(user_id, subject_type, subject_id, rating, canonical_score, source_scale, source_value)
         VALUES ($1, 'show', $2, 4.5, 90, '5_star_half', 4.5)`,
        [uId, showId],
      );
      await upgPool.query(
        `INSERT INTO consumption_sessions(id, user_id, media_type, work_type, work_id, started_at, original_values_json)
         VALUES ($1, $2, 'music', 'track', $3, '2026-04-03T12:00:00Z', '{"trackId":"t1","albumId":"a1"}'::jsonb)`,
        [sessId, uId, trackId],
      );
      await upgPool.query(
        `INSERT INTO challenges(id, title, format, creator_user_id, visibility, join_policy, state, starts_at, ends_at)
         VALUES ($1, 'Surviving Challenge', 'simple', $2, 'public', 'open', 'active', '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z')`,
        [chalId, uId],
      );

      // Apply Wave 0 migration 0035
      const m35 = await fs.readFile(
        path.resolve("drizzle/0035_wave0_consumption_stats_and_indexes.sql"),
        "utf8",
      );
      for (const stmt of m35.split("--> statement-breakpoint")) {
        const trimmed = stmt.trim();
        if (trimmed) await upgPool.query(trimmed);
      }

      // Verify user_stat_facts is dropped
      const reg = await upgPool.query(
        "SELECT to_regclass('public.user_stat_facts') AS present",
      );
      expect(reg.rows[0].present).toBeNull();

      // Verify legacy completed fact preserved into consumption_occurrences
      const occ = await upgPool.query(
        "SELECT work_type, work_id, provenance, source_type FROM consumption_occurrences WHERE user_id = $1 AND work_id = $2",
        [uId, bookId],
      );
      expect(occ.rowCount).toBe(1);
      expect(occ.rows[0]).toMatchObject({
        work_type: "book",
        work_id: bookId,
        provenance: "imported",
        source_type: "stats_migration",
      });

      // Verify legacy play fact preserved into consumption_sessions without fabricated durations
      const playSess = await upgPool.query(
        "SELECT source_type, active_duration_seconds, interval_precision FROM consumption_sessions WHERE user_id = $1 AND source_type = 'stats_migration'",
        [uId],
      );
      expect(playSess.rowCount).toBe(1);
      expect(playSess.rows[0].active_duration_seconds).toBeNull();
      expect(playSess.rows[0].interval_precision).toBe("unknown");

      // Verify dismissed & existing occurrences/sessions were NOT duplicated or resurrected
      const dupOrResurrectedOcc = await upgPool.query(
        "SELECT work_id, dismissed_at FROM consumption_occurrences WHERE user_id = $1 AND work_id = ANY($2)",
        [uId, [dismissedBookId, existingBookId]],
      );
      expect(dupOrResurrectedOcc.rowCount).toBe(2);
      expect(
        dupOrResurrectedOcc.rows.find((r) => r.work_id === dismissedBookId)
          ?.dismissed_at,
      ).not.toBeNull();

      const resurrectedPlay = await upgPool.query(
        "SELECT id FROM consumption_sessions WHERE user_id = $1 AND work_id = $2",
        [uId, dismissedPlayTrackId],
      );
      expect(resurrectedPlay.rowCount).toBe(1);

      // Verify music original_values_json migrated to domain_metadata_json
      const sess = await upgPool.query(
        "SELECT original_values_json, domain_metadata_json FROM consumption_sessions WHERE id = $1",
        [sessId],
      );
      expect(sess.rows[0].original_values_json).toBeNull();
      expect(sess.rows[0].domain_metadata_json).toEqual({
        trackId: "t1",
        albumId: "a1",
      });

      // Verify show rating normalized to tv_show
      const rat = await upgPool.query(
        "SELECT subject_type FROM user_ratings WHERE user_id = $1 AND subject_id = $2",
        [uId, showId],
      );
      expect(rat.rows[0].subject_type).toBe("tv_show");

      // Verify deleting creator user preserves challenge with creator_user_id = NULL
      await upgPool.query("DELETE FROM users WHERE id = $1", [uId]);
      const chal = await upgPool.query(
        "SELECT id, creator_user_id FROM challenges WHERE id = $1",
        [chalId],
      );
      expect(chal.rowCount).toBe(1);
      expect(chal.rows[0].creator_user_id).toBeNull();
    } finally {
      await upgPool.end();
      await adminPool.query(`DROP DATABASE "${upgradeDbName}" WITH (FORCE)`);
      await adminPool.end();
    }
  });

  it("prevents private sessions, ratings, and blocked viewers from leaking through Stats, Profile, and Rating aggregates", async () => {
    // Seed a book + private session + app session + private rating + followers rating
    const bookId = `b${suffix
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 5)
      .padEnd(5, "0")}`;
    await ctx.db.insert(schema.books).values({
      id: bookId,
      slug: `w0-book-${suffix}`,
      slugStatus: "canonical",
      title: "Wave 0 Privacy Book",
    });
    await ctx.libraryMembership.add(ownerId, "book", bookId);
    await ctx.libraryMembership.add(memberId, "book", bookId);
    await ctx.libraryMembership.add(followerId, "book", bookId);

    const now = new Date();
    // Private 3600s session vs App 600s session
    await ctx.db.insert(schema.consumptionSessions).values([
      {
        id: generateId(),
        userId: ownerId,
        mediaType: "books",
        workType: "book",
        workId: bookId,
        status: "ended",
        startedAt: new Date(now.getTime() - 7200_000),
        endedAt: new Date(now.getTime() - 3600_000),
        activeDurationSeconds: 3600,
        intervalPrecision: "aggregate_only",
        visibility: "private",
      },
      {
        id: generateId(),
        userId: ownerId,
        mediaType: "books",
        workType: "book",
        workId: bookId,
        status: "ended",
        startedAt: new Date(now.getTime() - 1200_000),
        endedAt: new Date(now.getTime() - 600_000),
        activeDurationSeconds: 600,
        intervalPrecision: "aggregate_only",
        visibility: "app",
      },
    ]);

    // Followers-only rating on bookId
    await ctx.db.insert(schema.userRatings).values({
      userId: ownerId,
      subjectType: "book",
      subjectId: bookId,
      rating: 5,
      canonicalScore: 100,
      sourceScale: "5_star_half",
      sourceValue: 5,
      visibility: "followers",
    });

    // Owner sees full 4200s and 1 rating via canonical /u/:handle/stats
    const ownerStats = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats?from=2000-01-01&to=2100-12-31`,
      headers: { cookie: ownerCookie },
    });
    expect(ownerStats.statusCode).toBe(200);
    expect(ownerStats.json().data.headline.readingSeconds).toBe(4200);
    expect(ownerStats.json().data.rating.count).toBe(1);

    // Non-follower member sees ONLY app 600s session and 0 ratings (followers rating hidden!)
    const memberStats = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats?from=2000-01-01&to=2100-12-31`,
      headers: { cookie: memberCookie },
    });
    expect(memberStats.statusCode).toBe(200);
    expect(memberStats.json().data.headline.readingSeconds).toBe(600);
    expect(memberStats.json().data.rating.count).toBe(0);

    // Follower sees app 600s (not private 3600s) + followers rating
    const followerStats = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats?from=2000-01-01&to=2100-12-31`,
      headers: { cookie: followerCookie },
    });
    expect(followerStats.statusCode).toBe(200);
    expect(followerStats.json().data.headline.readingSeconds).toBe(600);
    expect(followerStats.json().data.rating.count).toBe(1);

    // Blocked user receives 404 on shared stats URL
    const blockedStats = await app.inject({
      method: "GET",
      url: `/api/v1/u/${ownerHandle}/stats?from=2000-01-01&to=2100-12-31`,
      headers: { cookie: blockedCookie },
    });
    expect(blockedStats.statusCode).toBe(404);

    // Rating aggregate summary also respects followers visibility
    const memberRatingSummary = await ctx.userRatings.getSubjectRatingSummary(
      memberId,
      "book",
      bookId,
    );
    expect(memberRatingSummary.aggregate.count).toBe(0);

    const followerRatingSummary = await ctx.userRatings.getSubjectRatingSummary(
      followerId,
      "book",
      bookId,
    );
    expect(followerRatingSummary.aggregate.count).toBe(1);
  });

  it("enforces challenge authorization boundaries: declined invites revoke access, club challenges require moderator, admin cannot read private challenges, participant-only role can join/leave, and disabled achievements never crash completion", async () => {
    const startsAt = new Date(Date.now() - 86_400_000).toISOString();
    const endsAt = new Date(Date.now() + 86_400_000 * 30).toISOString();

    // 1. Private invite-only challenge with optional completion achievement
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Private Wave 0 Challenge",
        format: "simple",
        visibility: "private",
        joinPolicy: "invite_only",
        startsAt,
        endsAt,
        objectives: [
          {
            metric: "works",
            aggregation: { kind: "count" },
            target: 1,
            activity: "finish",
            basis: "completed",
            domains: ["books"],
          },
        ],
        achievement: { name: "Wave 0 Finisher" },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const challengeId = createRes.json().data.id as string;

    // Activate challenge
    const activateRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/challenges/${challengeId}`,
      headers: jsonHeaders(ownerCookie),
      payload: { state: "active" },
    });
    expect(activateRes.statusCode).toBe(200);

    // Admin cannot silently read another user's private challenge
    const adminRead = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${challengeId}`,
      headers: { cookie: adminCookie },
    });
    expect(adminRead.statusCode).toBe(403);

    // Blocked user cannot be invited
    const inviteBlocked = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${challengeId}/invites`,
      headers: jsonHeaders(ownerCookie),
      payload: { userId: blockedId },
    });
    expect(inviteBlocked.statusCode).toBe(403);

    // Invite member, member declines -> loses view & join access immediately
    const invRes = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${challengeId}/invites`,
      headers: jsonHeaders(ownerCookie),
      payload: { userId: memberId },
    });
    expect(invRes.statusCode).toBe(201);
    const inviteId = invRes.json().data.id as string;

    const declineRes = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/invites/${inviteId}/decline`,
      headers: { cookie: memberCookie, origin: "http://localhost:5173" },
    });
    expect(declineRes.statusCode).toBe(200);

    const viewAfterDecline = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${challengeId}`,
      headers: { cookie: memberCookie },
    });
    expect(viewAfterDecline.statusCode).toBe(403);

    const joinAfterDecline = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${challengeId}/join`,
      headers: { cookie: memberCookie, origin: "http://localhost:5173" },
    });
    expect(joinAfterDecline.statusCode).toBe(403);

    // Invite participant-only user (holds ONLY challenges.read): CAN accept & leave without challenges.write!
    const invPart = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${challengeId}/invites`,
      headers: jsonHeaders(ownerCookie),
      payload: { userId: participantOnlyId },
    });
    expect(invPart.statusCode).toBe(201);
    const partInviteId = invPart.json().data.id as string;

    const acceptPart = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/invites/${partInviteId}/accept`,
      headers: {
        cookie: participantOnlyCookie,
        origin: "http://localhost:5173",
      },
    });
    expect(acceptPart.statusCode).toBe(200);

    const leavePart = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${challengeId}/leave`,
      headers: {
        cookie: participantOnlyCookie,
        origin: "http://localhost:5173",
      },
    });
    expect(leavePart.statusCode).toBe(200);

    // Regular club member (with global CLUBS_WRITE) cannot create a club challenge
    const clubId = generateId();
    await ctx.db.insert(schema.clubs).values({
      id: clubId,
      ownerUserId: ownerId,
      name: `W0 Club ${suffix}`,
      visibility: "private",
    });
    await ctx.db.insert(schema.clubMembers).values([
      { clubId, userId: ownerId, role: "owner" },
      { clubId, userId: memberId, role: "member" },
    ]);
    const nonModClubChallenge = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(memberCookie),
      payload: {
        title: "Unauthorized Club Challenge",
        format: "simple",
        clubId,
        visibility: "club",
        joinPolicy: "club_members",
        startsAt,
        endsAt,
        objectives: [
          {
            metric: "works",
            aggregation: { kind: "count" },
            target: 1,
            activity: "finish",
            basis: "completed",
            domains: ["books"],
          },
        ],
      },
    });
    expect(nonModClubChallenge.statusCode).toBe(403);

    // Completing a challenge while achievements module is disabled does NOT crash
    await ctx.db.insert(schema.consumptionOccurrences).values({
      id: generateId(),
      userId: ownerId,
      workType: "book",
      workId: generateId(),
      status: "completed",
      completedAt: new Date(),
      provenance: "observed",
      sourceType: "feylore",
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${challengeId}/join`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });
    const prevFeatureModules =
      await ctx.systemSettings.getEnabledFeatureModules();
    await ctx.systemSettings.setEnabledFeatureModules(
      prevFeatureModules.filter((m) => m !== "achievements"),
    );
    try {
      const progressRes = await app.inject({
        method: "GET",
        url: `/api/v1/challenges/${challengeId}/progress`,
        headers: { cookie: ownerCookie },
      });
      expect(progressRes.statusCode).toBe(200);
      expect(progressRes.json().data.progress.completed).toBe(true);
    } finally {
      await ctx.systemSettings.setEnabledFeatureModules(prevFeatureModules);
    }

    // Club achievement source guard is registered and works without UnknownAchievementSourceError
    const ownerActor = {
      id: ownerId,
      permissions: await ctx.authz.loadUserPermissions(ownerId),
    };
    const clubDef = await ctx.achievements.defineAchievement(
      ownerActor as never,
      {
        key: `club-badge-${suffix}`,
        name: "Club Founding Member",
        source: { type: "club", id: clubId },
      },
    );
    expect(clubDef.sourceType).toBe("club");

    // Achievements UUID route works & rejects non-UUID with 400/422 (no 500 PG error)
    const badAchRoute = await app.inject({
      method: "GET",
      url: `/api/v1/users/not-a-uuid/achievements/definitions/${clubDef.id}`,
      headers: { cookie: ownerCookie },
    });
    expect([400, 422]).toContain(badAchRoute.statusCode);
    const ungrantedAchRoute = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/achievements/definitions/${clubDef.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(ungrantedAchRoute.statusCode).toBe(404);
    await ctx.achievements.grantAchievement({
      source: { type: "club", id: clubId },
      definitionKey: clubDef.key,
      recipientId: ownerId,
    });
    const grantedAchRoute = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/achievements/definitions/${clubDef.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(grantedAchRoute.statusCode).toBe(200);

    // Kid role (holds challenges.read) can create & join a personal (private) challenge,
    // but cannot create public or club challenges
    const kidId = await (async () => {
      const id = generateId();
      const pw = await hash("password123");
      await ctx.db.insert(schema.users).values({
        id,
        email: `w0-kid-${suffix}@test.local`,
        displayName: `W0 Kid ${suffix}`,
        displayNameNormalized: `w0 kid ${suffix}`,
        discriminator: "9001",
        profileHandle: `w0kid${suffix}`,
        profileVisibility: "private",
        passwordHash: pw,
      });
      const kidRole = await ctx.db.query.roles.findFirst({
        where: eq(schema.roles.name, ROLE_NAMES.KID),
      });
      if (kidRole) {
        await ctx.db
          .insert(schema.userRoles)
          .values({ userId: id, roleId: kidRole.id });
      }
      return id;
    })();
    const kidCookie = await login(`w0-kid-${suffix}@test.local`);
    const kidPrivateCreate = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(kidCookie),
      payload: {
        title: "Kid Personal Reading Challenge",
        format: "simple",
        visibility: "private",
        joinPolicy: "invite_only",
        startsAt,
        endsAt,
        objectives: [
          {
            metric: "works",
            aggregation: { kind: "count" },
            target: 1,
            activity: "finish",
            basis: "completed",
            domains: ["books"],
          },
        ],
      },
    });
    expect(kidPrivateCreate.statusCode).toBe(201);
    const kidPublicCreate = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(kidCookie),
      payload: {
        title: "Kid Public Challenge Forbidden",
        format: "simple",
        visibility: "public",
        joinPolicy: "open",
        startsAt,
        endsAt,
        objectives: [
          {
            metric: "works",
            aggregation: { kind: "count" },
            target: 1,
            activity: "finish",
            basis: "completed",
            domains: ["books"],
          },
        ],
      },
    });
    expect(kidPublicCreate.statusCode).toBe(403);
    expect(kidId).toBeTruthy();
  });

  it("blocks Goal candidate drill-down leakage and supports count_distinct, comics/tv/feylore_channel domains, merged-session exclusion, rating validation, and semantic Light-theme tokens", async () => {
    // 1. Goal candidate drill-down privacy
    const goalCreate = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Wave 0 Distinct Creators Goal",
        visibility: "app",
        metric: "works",
        aggregation: { kind: "count_distinct", field: "creator" },
        target: 2,
        activity: "finish",
        basis: "completed",
        domains: ["books"],
      },
    });
    expect([200, 201]).toContain(goalCreate.statusCode);
    const goalId = goalCreate.json().data.id as string;

    // Non-owner, non-participant member cannot read owner's evaluated candidates
    const leakedCandidates = await app.inject({
      method: "GET",
      url: `/api/v1/goals/${goalId}/candidates`,
      headers: { cookie: memberCookie },
    });
    expect(leakedCandidates.statusCode).toBe(403);

    // 2. Domain alias coverage for comic, tv_episode, feylore_channel
    for (const [workType, domain] of [
      ["comic", "comics"],
      ["tv_episode", "tv"],
      ["feylore_channel", "live_tv"],
    ] as const) {
      const ev = evaluateCandidate(
        { domains: [domain], startsAt: null, endsAt: null, rule: null },
        {
          workType,
          workId: generateId(),
          occurredAt: new Date(),
          attributes: {},
        },
      );
      expect(ev.eligible).toBe(true);
    }

    // 3. Merged sessions are excluded by ConsumptionCandidateService
    const primarySessId = generateId();
    const mergedSessId = generateId();
    const mWorkId = generateId();
    await ctx.db.insert(schema.consumptionSessions).values([
      {
        id: primarySessId,
        userId: memberId,
        mediaType: "books",
        workType: "book",
        workId: mWorkId,
        status: "ended",
        startedAt: new Date(),
        endedAt: new Date(),
        activeDurationSeconds: 1200,
      },
      {
        id: mergedSessId,
        userId: memberId,
        mediaType: "books",
        workType: "book",
        workId: mWorkId,
        status: "ended",
        startedAt: new Date(),
        endedAt: new Date(),
        activeDurationSeconds: 600,
        mergedIntoSessionId: primarySessId,
      },
    ]);
    const cands = await new ConsumptionCandidateService(ctx.db).getCandidates({
      userId: memberId,
      domains: ["books"],
      activity: "consumed",
      period: { startsAt: null, endsAt: null },
    });
    expect(cands.some((c) => c.distinctKey === `sess:${primarySessId}`)).toBe(
      true,
    );
    expect(cands.some((c) => c.distinctKey === `sess:${mergedSessId}`)).toBe(
      false,
    );

    // 4. Rating validation bounds & empty-criteria null
    expect(
      upsertSimpleRatingSchema.safeParse({
        mode: "simple",
        scale: "5_star_whole",
        value: 9,
      }).success,
    ).toBe(false);
    expect(
      upsertSimpleRatingSchema.safeParse({
        mode: "simple",
        scale: "5_star_half",
        value: 4.5,
      }).success,
    ).toBe(true);
    expect(
      calculateWeightedCanonicalScore(
        [
          {
            key: "c",
            name: "C",
            weight: 1,
            minScore: 1,
            maxScore: 10,
            displayOrder: 0,
          },
        ],
        {},
      ),
    ).toBeNull();

    // 5. Bingo & Quest style registries use semantic Feylore tokens (no self-referential CSS cycles or dark hexes)
    const bingoTokens = Object.values(BINGO_STYLE_REGISTRY[0]!.tokens);
    const questTokens = Object.values(QUEST_STYLE_REGISTRY[0]!.tokens);
    for (const token of [...bingoTokens, ...questTokens]) {
      expect(token).not.toMatch(/#[0-9a-fA-F]{3,6}/);
      expect(token).not.toMatch(/var\(--(?:bingo|quest)-/);
    }
  });

  it("meets < 200 ms p95 interactive target on representative Stats & 5x5 Bingo Challenge workloads", async () => {
    const perfUserId = generateId();
    const perfHandle = `w0perf${suffix}`;
    const perfEmail = `w0-perf-${suffix}@test.local`;
    const pw = await hash("password123");
    await ctx.db.insert(schema.users).values({
      id: perfUserId,
      email: perfEmail,
      displayName: "Perf User",
      displayNameNormalized: "perf user",
      discriminator: "7777",
      profileHandle: perfHandle,
      profileVisibility: "app",
      passwordHash: pw,
    });
    await ctx.db.insert(schema.profileHandleClaims).values({
      handle: perfHandle,
      claimantUserId: perfUserId,
      isActive: true,
    });
    await ctx.db
      .insert(schema.userPreferences)
      .values({ userId: perfUserId, timezone: "UTC" });
    const memberRole = await ctx.db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });
    if (memberRole) {
      await ctx.db
        .insert(schema.userRoles)
        .values({ userId: perfUserId, roleId: memberRole.id });
    }
    const perfCookie = await login(perfEmail);

    // Seed 500 sessions + 120 occurrences across 2 years
    const baseMs = Date.parse("2025-01-01T12:00:00Z");
    const sessBatch = Array.from({ length: 500 }, (_, i) => ({
      id: generateId(),
      userId: perfUserId,
      mediaType: i % 2 === 0 ? "books" : "music",
      workType: i % 2 === 0 ? "book" : "track",
      workId: generateId(),
      status: "ended",
      startedAt: new Date(baseMs + i * 86_400_000),
      endedAt: new Date(baseMs + i * 86_400_000 + 1800_000),
      activeDurationSeconds: 1800,
      intervalPrecision: "aggregate_only",
      visibility: "private",
    }));
    await ctx.db.insert(schema.consumptionSessions).values(sessBatch);

    const occBatch = Array.from({ length: 120 }, (_, i) => ({
      id: generateId(),
      userId: perfUserId,
      workType: "book",
      workId: generateId(),
      status: "completed",
      completedAt: new Date(baseMs + i * 5 * 86_400_000),
      provenance: "observed",
      sourceType: "feylore",
    }));
    await ctx.db.insert(schema.consumptionOccurrences).values(occBatch);

    // Create 5x5 Bingo challenge
    const squares = Array.from({ length: 25 }, (_, pos) =>
      pos === 12
        ? { position: pos, freeSpace: true, label: "Free Space" }
        : {
            position: pos,
            freeSpace: false,
            label: `Square ${pos + 1}`,
            objective: {
              metric: "works",
              aggregation: { kind: "count" },
              target: 1,
              activity: "finish",
              basis: "completed",
              domains: ["books"],
            },
          },
    );
    const bingoRes = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(perfCookie),
      payload: {
        title: "Wave 0 Perf 5x5 Bingo",
        format: "bingo",
        visibility: "private",
        joinPolicy: "open",
        startsAt: "2025-01-01T00:00:00.000Z",
        endsAt: "2027-01-01T00:00:00.000Z",
        board: {
          size: 5,
          victory: "line",
          styleKey: "default",
          squares,
        },
      },
    });
    expect(bingoRes.statusCode).toBe(201);
    const bingoId = bingoRes.json().data.id as string;
    await app.inject({
      method: "PATCH",
      url: `/api/v1/challenges/${bingoId}`,
      headers: jsonHeaders(perfCookie),
      payload: { state: "active" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/join`,
      headers: jsonHeaders(perfCookie),
    });

    const statsDurations: number[] = [];
    const bingoDurations: number[] = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      const sRes = await app.inject({
        method: "GET",
        url: `/api/v1/u/${perfHandle}/stats?from=2025-01-01&to=2025-12-31`,
        headers: { cookie: perfCookie },
      });
      statsDurations.push(performance.now() - t0);
      expect(sRes.statusCode).toBe(200);

      const t1 = performance.now();
      const bRes = await app.inject({
        method: "GET",
        url: `/api/v1/challenges/${bingoId}/board`,
        headers: { cookie: perfCookie },
      });
      bingoDurations.push(performance.now() - t1);
      expect(bRes.statusCode).toBe(200);
    }

    const statsP95 = percentile(statsDurations, 95);
    const bingoP95 = percentile(bingoDurations, 95);
    console.log(
      `[wave0-perf] stats p95=${statsP95.toFixed(1)}ms, 5x5 bingo board p95=${bingoP95.toFixed(1)}ms`,
    );
    expect(statsP95).toBeLessThan(200);
    expect(bingoP95).toBeLessThan(200);
  });
});
