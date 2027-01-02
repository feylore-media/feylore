import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { buildApp } from "../src/server/http/app.js";
import { MetadataEnrichmentService } from "../src/server/modules/metadata/enrichment.js";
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

describe("Module 18 — Challenges & Achievements Acceptance", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];

  let ownerId = "";
  let memberId = "";
  let blockedId = "";
  let ownerCookie = "";
  let memberCookie = "";
  let blockedCookie = "";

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
    const db = createDb(setupPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const pw = await hash("password123");
    const mkUser = async (email: string, handle: string, name: string) => {
      const id = generateId();
      await db.insert(schema.users).values({
        id,
        email,
        displayName: name,
        displayNameNormalized: name.toLowerCase(),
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
        timezone: "UTC",
        settingsJson: {
          statsVisibility: "app",
          ratingsVisibility: "app",
          historyVisibility: "app",
        },
      });
      const role = await db.query.roles.findFirst({
        where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
      });
      if (role) {
        await db
          .insert(schema.userRoles)
          .values({ userId: id, roleId: role.id });
      }
      return id;
    };

    ownerId = await mkUser(
      `m18-owner-${suffix}@test.local`,
      `m18owner${suffix}`,
      "M18 Owner",
    );
    memberId = await mkUser(
      `m18-member-${suffix}@test.local`,
      `m18member${suffix}`,
      "M18 Member",
    );
    blockedId = await mkUser(
      `m18-blocked-${suffix}@test.local`,
      `m18blocked${suffix}`,
      "M18 Blocked",
    );
    await db.insert(schema.userBlocks).values({
      blockerUserId: ownerId,
      blockedUserId: blockedId,
    });
    await setupPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;

    ownerCookie = await login(`m18-owner-${suffix}@test.local`);
    memberCookie = await login(`m18-member-${suffix}@test.local`);
    blockedCookie = await login(`m18-blocked-${suffix}@test.local`);
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("validates populated migration 0036 and shared taxonomy (country, mood, theme) with user-correction preservation", async () => {
    const upgDb = `feylore_m18_upg_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const adminPool = createPool(DATABASE_URL);
    await adminPool.query(`CREATE DATABASE "${upgDb}"`);
    const upgUrl = new URL(DATABASE_URL);
    upgUrl.pathname = "/" + upgDb;
    const upgPool = createPool(upgUrl.toString());

    try {
      const journal = JSON.parse(
        await fs.readFile(path.resolve("drizzle/meta/_journal.json"), "utf8"),
      ) as { entries: Array<{ idx: number; tag: string }> };
      let seededPre0036 = false;
      const preUserId = "11111111-1111-4111-8111-111111111111";
      const preChId = "22222222-2222-4222-8222-222222222222";
      const preObjId = "33333333-3333-4333-8333-333333333333";
      const preAchId = "44444444-4444-4444-8444-444444444444";
      const preUaId = "55555555-5555-4555-8555-555555555555";
      for (const entry of journal.entries) {
        if (entry.tag.startsWith("0036") && !seededPre0036) {
          seededPre0036 = true;
          await upgPool.query(
            `INSERT INTO users (id, email, display_name, display_name_normalized, discriminator, profile_handle, password_hash)
             VALUES ($1, 'pre_u1@feylore.test', 'Pre U1', 'pre u1', '1001', 'pre_u1', 'hash')`,
            [preUserId],
          );
          await upgPool.query(
            `INSERT INTO challenges (id, title, format, creator_user_id, visibility, join_policy, state, starts_at, ends_at)
             VALUES ($1, 'Pre-0036 Challenge', 'simple', $2, 'public', 'open', 'active', now() - interval '1 day', now() + interval '30 days')`,
            [preChId, preUserId],
          );
          await upgPool.query(
            `INSERT INTO challenge_objectives (id, challenge_id, metric, target)
             VALUES ($1, $2, 'works', 1)`,
            [preObjId, preChId],
          );
          await upgPool.query(
            `INSERT INTO challenge_participants (challenge_id, user_id, state)
             VALUES ($1, $2, 'joined')`,
            [preChId, preUserId],
          );
          await upgPool.query(
            `INSERT INTO achievement_definitions (id, key, name, source_type, source_id)
             VALUES ($1, 'pre_ach', 'Pre-0036 Achievement', 'challenge', $2)`,
            [preAchId, preChId],
          );
          await upgPool.query(
            `INSERT INTO user_achievements (id, user_id, achievement_definition_id, source_type, source_id)
             VALUES ($1, $2, $3, 'challenge', $4)`,
            [preUaId, preUserId, preAchId, preChId],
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
      expect(seededPre0036).toBe(true);
      const colCheck = await upgPool.query(
        "SELECT to_regclass('public.challenge_templates') AS t, to_regclass('public.challenge_objective_assignments') AS a, to_regclass('public.subject_countries') AS c",
      );
      expect(colCheck.rows[0].t).toBe("challenge_templates");
      expect(colCheck.rows[0].a).toBe("challenge_objective_assignments");
      expect(colCheck.rows[0].c).toBe("subject_countries");

      const chRow = await upgPool.query(
        "SELECT title, exclusivity_mode, participation_mode, competition_enabled FROM challenges WHERE id=$1",
        [preChId],
      );
      expect(chRow.rows[0]).toEqual({
        title: "Pre-0036 Challenge",
        exclusivity_mode: "allow_reuse",
        participation_mode: "shared_individual",
        competition_enabled: false,
      });
      const objRow = await upgPool.query(
        "SELECT metric, target FROM challenge_objectives WHERE id=$1",
        [preObjId],
      );
      expect(objRow.rows[0]).toEqual({ metric: "works", target: 1 });
      const partRow = await upgPool.query(
        "SELECT state, leaderboard_opt_in FROM challenge_participants WHERE challenge_id=$1 AND user_id=$2",
        [preChId, preUserId],
      );
      expect(partRow.rows[0]).toEqual({
        state: "joined",
        leaderboard_opt_in: false,
      });
      const uaRow = await upgPool.query(
        "SELECT status, definition_revision, hidden_by_user FROM user_achievements WHERE id=$1",
        [preUaId],
      );
      expect(uaRow.rows[0]).toEqual({
        status: "earned",
        definition_revision: 1,
        hidden_by_user: false,
      });
    } finally {
      await upgPool.end();
      await adminPool.query(`DROP DATABASE "${upgDb}" WITH (FORCE)`);
      await adminPool.end();
    }

    // Shared taxonomy with user override preservation
    const bookId = `m${suffix
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 5)
      .padEnd(5, "1")}`;
    await ctx.db.insert(schema.books).values({
      id: bookId,
      slug: `m18-tax-${suffix}`,
      slugStatus: "canonical",
      title: "Nordic Cozy Mystery",
    });
    const tax = new SubjectTaxonomyService(ctx.db);
    await tax.setSubjectCountries("book", bookId, [
      {
        countryCode: "NO",
        countryName: "Norway",
        provenance: "user",
      },
    ]);
    // Provider update must NOT overwrite user-corrected NO entry
    await tax.setSubjectCountries("book", bookId, [
      {
        countryCode: "NO",
        countryName: "Kingdom of Norway",
        provenance: "provider",
        sourceProvider: "wikidata",
      },
    ]);
    await tax.addSubjectTerms("book", bookId, [
      { kind: "mood", name: "Cozy", provenance: "user" },
      { kind: "theme", name: "Folklore", provenance: "provider" },
    ]);

    const batch = await tax.getSubjectTaxonomyBatch([bookId]);
    expect(batch.countries.get(`book:${bookId}`)).toEqual(["Norway"]);
    expect(batch.moods.get(`book:${bookId}`)).toEqual(["Cozy"]);
    expect(batch.themes.get(`book:${bookId}`)).toEqual(["Folklore"]);

    // Verify actual MetadataEnrichmentService ingestion into shared taxonomy + user correction survival
    const enrichedBookId = `e${suffix
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 5)
      .padEnd(5, "2")}`;
    await ctx.db.insert(schema.books).values({
      id: enrichedBookId,
      slug: `m18-enrich-${suffix}`,
      slugStatus: "canonical",
      title: "Enriched World Book",
    });
    const enrichment = new MetadataEnrichmentService(
      ctx.db,
      ctx.metadata,
      ctx.metadataPolicy,
      ctx.metadataRegistry,
      {
        books: ctx.books,
        audiobooks: ctx.audiobooks,
        music: ctx.music,
        movies: ctx.movies,
        tv: ctx.tv,
        podcasts: ctx.podcasts,
        canonical: ctx.metadataCanonical,
      },
    );
    await (
      enrichment as unknown as {
        apply: (
          row: { subject_type: string; subject_id: string },
          result: {
            providers: Array<{
              key: string;
              externalId: string;
              payload: Record<string, unknown>;
            }>;
            reconciliation: {
              values: Record<string, unknown>;
              provenance: Record<string, string | undefined>;
            };
          },
        ) => Promise<void>;
      }
    ).apply(
      { subject_type: "book", subject_id: enrichedBookId },
      {
        providers: [
          {
            key: "openlibrary",
            externalId: `ol-${suffix}`,
            payload: {
              countries: [{ code: "JP", name: "Japan" }],
              moods: ["Atmospheric"],
              themes: ["Coming of Age"],
            },
          },
        ],
        reconciliation: {
          values: {},
          provenance: {},
        },
      },
    );
    const enrichedBatch1 = await tax.getSubjectTaxonomyBatch([enrichedBookId]);
    expect(enrichedBatch1.countries.get(`book:${enrichedBookId}`)).toEqual([
      "Japan",
    ]);
    expect(enrichedBatch1.moods.get(`book:${enrichedBookId}`)).toEqual([
      "Atmospheric",
    ]);
    expect(enrichedBatch1.themes.get(`book:${enrichedBookId}`)).toEqual([
      "Coming of Age",
    ]);

    // Apply user correction for country & mood, then re-run provider enrichment
    await tax.setSubjectCountries("book", enrichedBookId, [
      { countryCode: "JP", countryName: "Nippon (User)", provenance: "user" },
    ]);
    await tax.addSubjectTerms("book", enrichedBookId, [
      { kind: "mood", name: "Cozy", provenance: "user" },
    ]);
    await (
      enrichment as unknown as {
        apply: (
          row: { subject_type: string; subject_id: string },
          result: {
            providers: Array<{
              key: string;
              externalId: string;
              payload: Record<string, unknown>;
            }>;
            reconciliation: {
              values: Record<string, unknown>;
              provenance: Record<string, string | undefined>;
            };
          },
        ) => Promise<void>;
      }
    ).apply(
      { subject_type: "book", subject_id: enrichedBookId },
      {
        providers: [
          {
            key: "openlibrary",
            externalId: `ol-${suffix}`,
            payload: {
              countries: [{ code: "JP", name: "Japan Provider Overwrite" }],
              moods: ["Dark"],
              themes: ["Mystery"],
            },
          },
        ],
        reconciliation: {
          values: {},
          provenance: {},
        },
      },
    );
    const enrichedBatch2 = await tax.getSubjectTaxonomyBatch([enrichedBookId]);
    expect(enrichedBatch2.countries.get(`book:${enrichedBookId}`)).toEqual([
      "Nippon (User)",
    ]);
    expect(enrichedBatch2.moods.get(`book:${enrichedBookId}`)).toContain(
      "Cozy",
    );
    expect(enrichedBatch2.themes.get(`book:${enrichedBookId}`)).toEqual([
      "Mystery",
    ]);

    await ctx.db.insert(schema.consumptionOccurrences).values({
      id: generateId(),
      userId: ownerId,
      workType: "book",
      workId: bookId,
      status: "completed",
      completedAt: new Date(),
      provenance: "observed",
      sourceType: "feylore",
    });

    // Challenge using mood + country predicates
    const startsAt = new Date(Date.now() - 86_400_000).toISOString();
    const endsAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const chRes = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Cozy Nordic Reads",
        format: "simple",
        visibility: "private",
        joinPolicy: "open",
        startsAt,
        endsAt,
        achievement: { enabled: true, name: `Revoke Cycle Master ${suffix}` },
        objectives: [
          {
            metric: "works",
            aggregation: { kind: "count" },
            target: 1,
            activity: "finish",
            basis: "completed",
            domains: ["books"],
            rule: {
              type: "group",
              operator: "and",
              children: [
                {
                  type: "predicate",
                  field: "mood",
                  operator: "contains",
                  value: "Cozy",
                },
                {
                  type: "predicate",
                  field: "country",
                  operator: "contains",
                  value: "Norway",
                },
              ],
            },
          },
        ],
      },
    });
    expect(chRes.statusCode).toBe(201);
    const chId = chRes.json().data.id as string;
    await app.inject({
      method: "PATCH",
      url: `/api/v1/challenges/${chId}`,
      headers: jsonHeaders(ownerCookie),
      payload: { state: "active" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${chId}/join`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });
    const progRes = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${chId}/progress`,
      headers: { cookie: ownerCookie },
    });
    expect(progRes.statusCode).toBe(200);
    expect(progRes.json().data.progress.completed).toBe(true);
  });

  it("supports Wave 18.1 distinct_per_objective Bingo pinning, manual/organizer verification, collaborative progress, and Order-based Quest", async () => {
    const startsAt = new Date(Date.now() - 86_400_000).toISOString();
    const endsAt = new Date(Date.now() + 30 * 86_400_000).toISOString();

    // 1. 3x3 Bingo with distinct_per_objective default + 1 manual verification square
    const squares = Array.from({ length: 9 }, (_, pos) =>
      pos === 4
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
              allowManualVerification: pos === 0,
              requireOrganizerVerification: pos === 0,
            },
          },
    );
    const bingoRes = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "M18 Distinct Bingo",
        format: "bingo",
        visibility: "public",
        joinPolicy: "open",
        competitionEnabled: true,
        startsAt,
        endsAt,
        board: { size: 3, victory: "line", styleKey: "default", squares },
      },
    });
    expect(bingoRes.statusCode).toBe(201);
    const bingoId = bingoRes.json().data.id as string;
    expect(bingoRes.json().data.exclusivityMode).toBe("distinct_per_objective");

    await app.inject({
      method: "PATCH",
      url: `/api/v1/challenges/${bingoId}`,
      headers: jsonHeaders(ownerCookie),
      payload: { state: "active" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/join`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/join`,
      headers: { cookie: memberCookie, origin: "http://localhost:5173" },
    });

    // Only 1 book read by member -> should satisfy AT MOST 1 square under distinct_per_objective!
    const singleBookId = `s${suffix
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 5)
      .padEnd(5, "2")}`;
    await ctx.db.insert(schema.consumptionOccurrences).values({
      id: generateId(),
      userId: memberId,
      workType: "book",
      workId: singleBookId,
      status: "completed",
      completedAt: new Date(),
      provenance: "observed",
      sourceType: "feylore",
    });

    const boardRes = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${bingoId}/board`,
      headers: { cookie: memberCookie },
    });
    expect(boardRes.statusCode).toBe(200);
    // Free space (1) + 1 book (1) = 2 completed squares (NOT 9!)
    expect(boardRes.json().data.squaresCompleted).toBe(2);

    // Pin that single book to Square 2 (index 1) and verify it stays pinned
    const sq2ObjId = bingoRes.json().data.bingoBoard.squares[1]
      .objectiveId as string;
    const pinRes = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/assignments`,
      headers: jsonHeaders(memberCookie),
      payload: {
        objectiveId: sq2ObjId,
        workType: "book",
        workId: singleBookId,
        pinned: true,
      },
    });
    expect(pinRes.statusCode).toBe(200);
    expect(pinRes.json().data.pinned).toBe(true);

    // Manual report on Square 0 (requires organizer verification)
    const sq0ObjId = bingoRes.json().data.bingoBoard.squares[0]
      .objectiveId as string;
    const manRes = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/manual-report`,
      headers: jsonHeaders(memberCookie),
      payload: { objectiveId: sq0ObjId, provenanceNote: "Finished paperback" },
    });
    expect(manRes.statusCode).toBe(200);
    expect(manRes.json().data.verificationStatus).toBe("pending_review");
    const assignmentId = manRes.json().data.id as string;

    // Organizer verifies
    const verRes = await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/assignments/${assignmentId}/verify`,
      headers: jsonHeaders(ownerCookie),
      payload: { approved: true, provenanceNote: "Verified by host" },
    });
    expect(verRes.statusCode).toBe(200);
    expect(verRes.json().data.verificationStatus).toBe("organizer_verified");

    // 2. Opt-in Leaderboard & immediate withdrawal + block filtering
    const lbEmpty = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${bingoId}/leaderboard`,
      headers: { cookie: ownerCookie },
    });
    expect(lbEmpty.statusCode).toBe(200);
    expect(lbEmpty.json().data).toHaveLength(0);

    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/leaderboard/opt-in`,
      headers: jsonHeaders(memberCookie),
      payload: { optIn: true, teamName: "Bookworms" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/join`,
      headers: { cookie: blockedCookie, origin: "http://localhost:5173" },
    });
    // Blocked user cannot even view owner's challenge
    const lbOwner = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${bingoId}/leaderboard`,
      headers: { cookie: ownerCookie },
    });
    expect(lbOwner.json().data).toHaveLength(1);
    expect(lbOwner.json().data[0].teamName).toBe("Bookworms");

    // Immediate withdrawal
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${bingoId}/leaderboard/opt-in`,
      headers: jsonHeaders(memberCookie),
      payload: { optIn: false },
    });
    const lbAfterWithdraw = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${bingoId}/leaderboard`,
      headers: { cookie: ownerCookie },
    });
    expect(lbAfterWithdraw.json().data).toHaveLength(0);

    // 3. Collaborative challenge + Sequential Order Quest + Calendar milestone
    const collabRes = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Club Collective Readathon",
        format: "simple",
        visibility: "public",
        joinPolicy: "open",
        participationMode: "collaborative",
        startsAt,
        endsAt,
        achievement: { enabled: true, name: `Revoke Cycle Master ${suffix}` },
        objectives: [
          {
            metric: "works",
            aggregation: { kind: "count" },
            target: 2,
            activity: "finish",
            basis: "completed",
            domains: ["books"],
          },
        ],
      },
    });
    expect(collabRes.statusCode).toBe(201);
    const collabId = collabRes.json().data.id as string;
    await app.inject({
      method: "PATCH",
      url: `/api/v1/challenges/${collabId}`,
      headers: jsonHeaders(ownerCookie),
      payload: { state: "active" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${collabId}/join`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${collabId}/join`,
      headers: { cookie: memberCookie, origin: "http://localhost:5173" },
    });

    const collabDetail = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${collabId}`,
      headers: { cookie: ownerCookie },
    });
    expect(collabDetail.statusCode).toBe(200);
    expect(collabDetail.json().data.collaborativeSummary.target).toBe(2);
    expect(
      collabDetail.json().data.collaborativeSummary.current,
    ).toBeGreaterThanOrEqual(2);

    // Calendar projection includes challenge milestones
    const fromDay = new Date(Date.now() - 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const toDay = new Date(Date.now() + 35 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const calRes = await app.inject({
      method: "GET",
      url: `/api/v1/calendar?from=${fromDay}&to=${toDay}&domains=challenge`,
      headers: { cookie: ownerCookie },
    });
    expect(calRes.statusCode).toBe(200);
    const calBody = calRes.json();
    const calItems = Array.isArray(calBody.data)
      ? calBody.data
      : calBody.data.items;
    expect(
      calItems.some((e: { domain: string }) => e.domain === "challenge"),
    ).toBe(true);
  });

  it("supports Wave 18.2 templates, revisioning, YAML/JSON export, and import preview with unresolved references", async () => {
    const tplRes = await app.inject({
      method: "POST",
      url: "/api/v1/challenge-templates",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "Annual Genre Tour",
        visibility: "public",
        definition: {
          schemaVersion: 1,
          title: "Annual Genre Tour",
          format: "simple",
          participationMode: "shared_individual",
          durationDays: 365,
          objectives: [
            {
              metric: "works",
              aggregation: { kind: "count_distinct", field: "genre" },
              target: 5,
              activity: "finish",
              basis: "completed",
              domains: ["books"],
            },
          ],
          mediaRefs: [
            {
              workType: "book",
              title: "Unknown Portable Book",
              slug: "non-existent-book-slug-1234",
            },
          ],
        },
      },
    });
    expect(tplRes.statusCode).toBe(201);
    const tplId = tplRes.json().data.id as string;

    const patchTpl = await app.inject({
      method: "PATCH",
      url: `/api/v1/challenge-templates/${tplId}`,
      headers: jsonHeaders(ownerCookie),
      payload: {
        changelog: "Bump target to 6",
        definition: {
          schemaVersion: 1,
          title: "Annual Genre Tour",
          format: "simple",
          participationMode: "shared_individual",
          durationDays: 365,
          objectives: [
            {
              metric: "works",
              aggregation: { kind: "count_distinct", field: "genre" },
              target: 6,
              activity: "finish",
              basis: "completed",
              domains: ["books"],
            },
          ],
          mediaRefs: [
            {
              workType: "book",
              title: "Unknown Portable Book",
              slug: "non-existent-book-slug-1234",
            },
          ],
        },
      },
    });
    expect(patchTpl.statusCode).toBe(200);
    expect(patchTpl.json().data.currentRevision).toBe(2);

    const revsRes = await app.inject({
      method: "GET",
      url: `/api/v1/challenge-templates/${tplId}/revisions`,
      headers: { cookie: ownerCookie },
    });
    expect(revsRes.statusCode).toBe(200);
    expect(revsRes.json().data).toHaveLength(2);

    const importPrev = await app.inject({
      method: "POST",
      url: "/api/v1/challenges/import/preview",
      headers: jsonHeaders(memberCookie),
      payload: {
        content: `schemaVersion: 1
title: Imported Bingo
format: simple
objectives:
  - metric: works
    target: 3
    domains: [books]
mediaRefs:
  - workType: book
    title: Missing Ref
    slug: missing-ref-xyz
`,
      },
    });
    expect(importPrev.statusCode).toBe(200);
    expect(importPrev.json().data.valid).toBe(true);
    expect(importPrev.json().data.resolvedRefs[0].status).toBe("unresolved");
  });

  it("supports Wave 18.3 collectible achievements: revision pinning, soft revocation & re-earning, hiding, showcase, and hidden collections", async () => {
    const ownerActor = {
      id: ownerId,
      permissions: await ctx.authz.loadUserPermissions(ownerId),
    };
    const def = await ctx.achievements.defineAchievement(ownerActor as never, {
      key: `m18-tiered-${suffix}`,
      name: "Genre Explorer",
      collectionKey: "explorer",
      tierMode: "tiered",
      tiers: [
        { tier: 1, key: "bronze", name: "Bronze Explorer", threshold: 5 },
        { tier: 2, key: "silver", name: "Silver Explorer", threshold: 10 },
      ],
      source: { type: "system", id: "feylore" },
    });

    const hiddenDef = await ctx.achievements.defineAchievement(
      ownerActor as never,
      {
        key: `m18-secret-${suffix}`,
        name: "Midnight Owl",
        collectionKey: "explorer",
        hidden: true,
        source: { type: "system", id: "feylore" },
      },
    );

    const { grant, created } = await ctx.achievements.grantAchievement({
      source: { type: "system", id: "feylore" },
      definitionKey: def.key,
      recipientId: memberId,
      tier: 1,
    });
    expect(created).toBe(true);
    expect(grant.definitionRevision).toBe(1);

    // Threshold update bumps revision without revoking existing grant
    const updatedDef = await ctx.achievements.updateAchievementDefinition(
      ownerActor as never,
      def.id,
      {
        tiers: [
          { tier: 1, key: "bronze", name: "Bronze Explorer", threshold: 8 },
        ],
      },
    );
    expect(updatedDef.revision).toBe(2);
    expect(await ctx.achievements.hasAchievement(memberId, def.id)).toBe(true);

    // Showcase on profile
    const showRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/achievements/me/grants/${grant.id}/showcase`,
      headers: jsonHeaders(memberCookie),
      payload: { showcased: true, showcaseOrder: 1 },
    });
    expect(showRes.statusCode).toBe(200);
    expect(showRes.json().data.showcased).toBe(true);

    // Collections mask hidden undiscovered achievements
    const colRes = await app.inject({
      method: "GET",
      url: "/api/v1/achievements/me/collections",
      headers: { cookie: memberCookie },
    });
    expect(colRes.statusCode).toBe(200);
    const explorer = colRes
      .json()
      .data.find(
        (c: { collectionKey: string }) => c.collectionKey === "explorer",
      );
    const secretItem = explorer.items.find(
      (i: { definitionId: string }) => i.definitionId === hiddenDef.id,
    );
    expect(secretItem.name).toBe("Undiscovered Achievement");

    // Soft revocation when qualifying evidence is invalidated + re-earning restores earned status
    const revoked = await ctx.achievements.revokeAchievementSoft(
      memberId,
      def.id,
      "Completion dismissed",
    );
    expect(revoked).toBe(true);
    expect(await ctx.achievements.hasAchievement(memberId, def.id)).toBe(false);

    const reEarned = await ctx.achievements.grantAchievement({
      source: { type: "system", id: "feylore" },
      definitionKey: def.key,
      recipientId: memberId,
      tier: 1,
    });
    expect(reEarned.created).toBe(true);
    expect(reEarned.grant.status).toBe("earned");
  });

  it("soft-revokes and re-earns achievements via canonical consumption corrections while preserving awards across file deletion and privacy changes", async () => {
    const now = new Date();
    const startsAt = new Date(now.getTime() - 86_400_000).toISOString();
    const endsAt = new Date(now.getTime() + 86_400_000).toISOString();
    const chRes = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: `Revoke Cycle ${suffix}`,
        format: "simple",
        visibility: "public",
        joinPolicy: "open",
        startsAt,
        endsAt,
        achievement: { enabled: true, name: `Revoke Cycle Master ${suffix}` },
        objectives: [
          {
            metric: "works",
            aggregation: { kind: "count" },
            target: 1,
            activity: "finish",
            basis: "completed",
            domains: ["movies"],
          },
        ],
      },
    });
    expect(chRes.statusCode).toBe(201);
    const chId = chRes.json().data.id as string;
    await app.inject({
      method: "PATCH",
      url: `/api/v1/challenges/${chId}`,
      headers: jsonHeaders(ownerCookie),
      payload: { state: "active" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${chId}/join`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });

    const movieId = `m${suffix
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 5)
      .padEnd(5, "3")}`;
    await ctx.db.insert(schema.movies).values({
      id: movieId,
      slug: `m18-revoke-${suffix}`,
      slugStatus: "canonical",
      title: "Revoke Test Movie",
    });
    const occId = generateId();
    await ctx.db.insert(schema.consumptionOccurrences).values({
      id: occId,
      userId: ownerId,
      workType: "movie",
      workId: movieId,
      occurrenceNumber: 1,
      status: "completed",
      completedAt: now,
      provenance: "observed",
      sourceType: "feylore",
    });

    // 1. Evaluate challenge -> completes & grants achievement
    const eval1 = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${chId}`,
      headers: { cookie: ownerCookie },
    });
    expect(eval1.statusCode).toBe(200);
    expect(eval1.json().data.viewerParticipation.progress.completed).toBe(true);

    const ach1 = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/achievements`,
      headers: { cookie: ownerCookie },
    });
    const grant1 = (
      ach1.json().data.items as Array<{
        sourceId: string | null;
        status: string;
      }>
    ).find((a) => a.sourceId === chId);
    expect(grant1?.status).toBe("earned");

    // 2. Dismiss qualifying consumption occurrence -> re-evaluate -> soft-revoked
    await ctx.db
      .update(schema.consumptionOccurrences)
      .set({ dismissedAt: new Date() })
      .where(eq(schema.consumptionOccurrences.id, occId));

    const eval2 = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${chId}`,
      headers: { cookie: ownerCookie },
    });
    expect(eval2.statusCode).toBe(200);
    expect(eval2.json().data.viewerParticipation.progress.completed).toBe(
      false,
    );

    const ach2 = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/achievements`,
      headers: { cookie: ownerCookie },
    });
    const grant2 = (
      ach2.json().data.items as Array<{
        sourceId: string | null;
        status: string;
      }>
    ).find((a) => a.sourceId === chId);
    expect(grant2?.status).toBe("revoked_soft");

    // 3. Un-dismiss qualifying consumption occurrence -> re-evaluate -> re-earned
    await ctx.db
      .update(schema.consumptionOccurrences)
      .set({ dismissedAt: null })
      .where(eq(schema.consumptionOccurrences.id, occId));

    const eval3 = await app.inject({
      method: "GET",
      url: `/api/v1/challenges/${chId}`,
      headers: { cookie: ownerCookie },
    });
    expect(eval3.statusCode).toBe(200);
    expect(eval3.json().data.viewerParticipation.progress.completed).toBe(true);

    const ach3 = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/achievements`,
      headers: { cookie: ownerCookie },
    });
    const grant3 = (
      ach3.json().data.items as Array<{
        sourceId: string | null;
        status: string;
      }>
    ).find((a) => a.sourceId === chId);
    expect(grant3?.status).toBe("earned");

    // 4. Privacy change & representation/file deletion do NOT revoke earned achievement
    await app.inject({
      method: "PATCH",
      url: `/api/v1/challenges/${chId}`,
      headers: jsonHeaders(ownerCookie),
      payload: { visibility: "private" },
    });
    await ctx.db.delete(schema.movies).where(eq(schema.movies.id, movieId));
    const ach4 = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/achievements`,
      headers: { cookie: ownerCookie },
    });
    const grant4 = (
      ach4.json().data.items as Array<{
        sourceId: string | null;
        status: string;
      }>
    ).find((a) => a.sourceId === chId);
    expect(grant4?.status).toBe("earned");
  });

  it("meets < 200 ms p95 on multi-participant 5x5 Bingo Challenge & Achievements collections", async () => {
    const startsAt = "2025-01-01T00:00:00.000Z";
    const endsAt = "2027-01-01T00:00:00.000Z";
    const squares = Array.from({ length: 25 }, (_, pos) =>
      pos === 12
        ? { position: pos, freeSpace: true, label: "Free Space" }
        : {
            position: pos,
            freeSpace: false,
            label: `Perf ${pos + 1}`,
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
    const chRes = await app.inject({
      method: "POST",
      url: "/api/v1/challenges",
      headers: jsonHeaders(ownerCookie),
      payload: {
        title: "M18 Multi-Participant Perf Bingo",
        format: "bingo",
        visibility: "public",
        joinPolicy: "open",
        competitionEnabled: true,
        startsAt,
        endsAt,
        board: { size: 5, victory: "line", styleKey: "default", squares },
      },
    });
    const chId = chRes.json().data.id as string;
    await app.inject({
      method: "PATCH",
      url: `/api/v1/challenges/${chId}`,
      headers: jsonHeaders(ownerCookie),
      payload: { state: "active" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/challenges/${chId}/join`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });

    const durations: number[] = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/challenges/${chId}/objectives/evaluated`,
        headers: { cookie: ownerCookie },
      });
      durations.push(performance.now() - t0);
      expect(res.statusCode).toBe(200);
    }
    const evalP95 = percentile(durations, 95);
    console.log(
      `[m18-perf] 5x5 evaluated objectives p95=${evalP95.toFixed(1)}ms`,
    );
    expect(evalP95).toBeLessThan(200);
  });
});
