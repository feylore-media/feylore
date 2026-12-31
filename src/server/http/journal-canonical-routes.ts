import type { FastifyInstance } from "fastify";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { ForbiddenError } from "../../shared/errors.js";
import { requireAuth, requireExpectedAccountMatch } from "./auth-hooks.js";
import {
  DEFAULT_VISIBILITY_PREFERENCES,
  contentVisibilitySchema,
  defaultVisibilityPreferencesSchema,
  editSessionInputSchema,
  manualSessionInputSchema,
  progressUpdateInputSchema,
  sessionHeartbeatInputSchema,
} from "../../shared/consumption.js";
import { ianaTimezoneSchema, localDayKey } from "../../shared/timezone.js";
import { canonicalLocatorSchema } from "../../shared/locator/index.js";
import { ContentAudiencePolicyService } from "../modules/audience/policy.js";
import { ConsumptionProgressService } from "../modules/consumption-progress/service.js";
import {
  ConsumptionSessionService,
  computeOverlapSafeDuration,
} from "../modules/consumption-sessions/service.js";
import { JournalService } from "../modules/journal/service.js";
import {
  ProgressSyncEngine,
  type SyncCategory,
  type SyncDirection,
} from "../modules/progress-sync/engine.js";
import {
  UserReviewService,
  confirmJournalEntryEquivalentLocator,
} from "../modules/ratings/user-reviews-service.js";
import type { FederationPolicyService } from "../modules/federation/policy.js";

const createJournalSchema = z.object({
  workType: z.string().min(1).max(64).nullable().optional(),
  workId: z.string().min(1).max(128).nullable().optional(),
  kind: z.enum(["note", "quote", "highlight"]).default("note"),
  content: z.string().min(1).max(20000),
  note: z.string().max(10000).nullable().optional(),
  occurrenceId: z.uuid().nullable().optional(),
  manifestationId: z.uuid().nullable().optional(),
  representationId: z.uuid().nullable().optional(),
  locator: canonicalLocatorSchema.nullable().optional(),
  visibility: contentVisibilitySchema.optional(),
  federateEnabled: z.boolean().optional(),
});

const updateJournalSchema = z.object({
  content: z.string().min(1).max(20000).optional(),
  note: z.string().max(10000).nullable().optional(),
  visibility: contentVisibilitySchema.optional(),
  federateEnabled: z.boolean().optional(),
  locator: canonicalLocatorSchema.nullable().optional(),
});

const upsertReviewSchema = z.object({
  workType: z.string().min(1).max(64),
  workId: z.string().min(1).max(128),
  occurrenceId: z.uuid().nullable().optional(),
  status: z.enum(["draft", "published"]).optional(),
  title: z.string().max(500).nullable().optional(),
  summary: z.string().max(2000).nullable().optional(),
  body: z.string().max(50000).nullable().optional(),
  recommendation: z.string().max(64).nullable().optional(),
  trajectory: z
    .array(
      z.object({
        progress: z.number().min(0).max(100),
        rating: z.number().min(0).max(100),
      }),
    )
    .nullable()
    .optional(),
  visibility: contentVisibilitySchema.optional(),
  federateEnabled: z.boolean().optional(),
  spoilerProtected: z.boolean().optional(),
  spoilerBoundary: canonicalLocatorSchema.nullable().optional(),
});

const journalPrefsPatchSchema = z.object({
  timezone: ianaTimezoneSchema.optional(),
  sessionRecordingEnabled: z.boolean().optional(),
  defaultVisibility: defaultVisibilityPreferencesSchema.partial().optional(),
});

const confirmLocatorSchema = z.object({
  workType: z.string().min(1).max(64),
  workId: z.string().min(1).max(128),
  representationId: z.uuid().nullable(),
  manifestationId: z.uuid().nullable().optional(),
  locator: canonicalLocatorSchema,
});

const syncPolicyPatchSchema = z.object({
  adapterKey: z.string().min(1).max(64),
  connectionId: z.uuid().nullable().optional(),
  appCredentialId: z.uuid().nullable().optional(),
  category: z.enum([
    "progress",
    "status",
    "occurrences",
    "sessions",
    "bookmarks",
    "annotations",
    "journal",
    "ratings",
  ]),
  direction: z.enum([
    "disabled",
    "import_only",
    "export_only",
    "bidirectional",
  ]),
});

/**
 * Canonical Module 14 routes — personal ownership model:
 * All personal Journal, review, progress, occurrence, session, and sync
 * preference endpoints require ONLY `requireAuth` (+ expected account match).
 * Library-mutation write capabilities are NEVER required for personal records.
 */
export function registerCanonicalJournalRoutes(
  app: FastifyInstance,
  db: Database,
  federationPolicy?: FederationPolicyService,
  audiencePolicy?: ContentAudiencePolicyService,
) {
  const audience =
    audiencePolicy ?? new ContentAudiencePolicyService(db, federationPolicy);
  const progressService = new ConsumptionProgressService(db);
  const sessionService = new ConsumptionSessionService(db);
  const journalService = new JournalService(db, audience);
  const reviewService = new UserReviewService(db, audience);
  const syncEngine = new ProgressSyncEngine(db, progressService);

  /**
   * Verify the authenticated user has access to a Work via library membership
   * or physical ownership before creating NEW Work-associated personal records.
   * Does NOT require library-mutation permissions.
   * Existing personal records remain manageable even after access revocation.
   */
  async function assertWorkAccessible(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<void> {
    const member = await db.query.libraryMemberships.findFirst({
      where: and(
        eq(schema.libraryMemberships.userId, userId),
        eq(schema.libraryMemberships.targetType, workType),
        eq(schema.libraryMemberships.targetId, workId),
      ),
      columns: { targetId: true },
    });
    if (member) return;

    const holding = await db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, workType),
        eq(schema.physicalHoldings.workId, workId),
      ),
      columns: { id: true },
    });
    if (holding) return;

    throw new ForbiddenError("You do not have access to this work");
  }

  // --- Journal preferences (timezone + recording toggle + per-type visibility defaults) ---
  app.get("/api/v1/journal/preferences", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const prefs = await db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: {
        timezone: true,
        sessionRecordingEnabled: true,
        progressSyncEnabled: true,
        defaultVisibilityJson: true,
      },
    });
    return {
      data: {
        timezone: prefs?.timezone ?? "UTC",
        sessionRecordingEnabled: prefs?.sessionRecordingEnabled ?? true,
        progressSyncEnabled: prefs?.progressSyncEnabled ?? true,
        defaultVisibility: {
          ...DEFAULT_VISIBILITY_PREFERENCES,
          ...(prefs?.defaultVisibilityJson ?? {}),
        },
      },
    };
  });

  app.patch("/api/v1/journal/preferences", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = journalPrefsPatchSchema.parse(request.body ?? {});
    const existing = await db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: {
        timezone: true,
        sessionRecordingEnabled: true,
        defaultVisibilityJson: true,
      },
    });
    const nextVis = {
      ...DEFAULT_VISIBILITY_PREFERENCES,
      ...(existing?.defaultVisibilityJson ?? {}),
      ...(body.defaultVisibility ?? {}),
    };
    await db
      .insert(schema.userPreferences)
      .values({
        userId: user.id,
        timezone: body.timezone ?? existing?.timezone ?? "UTC",
        sessionRecordingEnabled:
          body.sessionRecordingEnabled ??
          existing?.sessionRecordingEnabled ??
          true,
        defaultVisibilityJson: nextVis,
      })
      .onConflictDoUpdate({
        target: schema.userPreferences.userId,
        set: {
          ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
          ...(body.sessionRecordingEnabled !== undefined
            ? { sessionRecordingEnabled: body.sessionRecordingEnabled }
            : {}),
          ...(body.defaultVisibility !== undefined
            ? { defaultVisibilityJson: nextVis }
            : {}),
        },
      });
    return {
      data: {
        timezone: body.timezone ?? existing?.timezone ?? "UTC",
        sessionRecordingEnabled:
          body.sessionRecordingEnabled ??
          existing?.sessionRecordingEnabled ??
          true,
        defaultVisibility: nextVis,
      },
    };
  });

  // --- Journal entries (standalone + Work-linked) ---
  app.get<{
    Querystring: {
      kind?: string;
      workType?: string;
      workId?: string;
      sourceType?: string;
      visibility?: string;
      search?: string;
      limit?: string;
      offset?: string;
    };
  }>("/api/v1/journal/entries", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const result = await journalService.listPersonalJournal(user.id, {
      kind: request.query.kind as
        | "note"
        | "quote"
        | "highlight"
        | "annotation"
        | "bookmark"
        | "rating"
        | "review"
        | undefined,
      workType: request.query.workType,
      workId: request.query.workId,
      sourceType: request.query.sourceType,
      visibility: request.query.visibility as
        "private" | "followers" | "app" | undefined,
      search: request.query.search,
      limit: request.query.limit ? Number(request.query.limit) : undefined,
      offset: request.query.offset ? Number(request.query.offset) : undefined,
    });
    return {
      data: result.items,
      total: result.total,
      hasMore: result.hasMore,
    };
  });

  app.post("/api/v1/journal/entries", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = createJournalSchema.parse(request.body ?? {});
    if (body.workType && body.workId) {
      await assertWorkAccessible(user.id, body.workType, body.workId);
    }
    const prefs = await db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: { defaultVisibilityJson: true },
    });
    const defaultForKind = (prefs?.defaultVisibilityJson?.[body.kind] ??
      "private") as "private" | "followers" | "app";
    const created = await journalService.createEntry(user.id, {
      ...body,
      visibility: body.visibility ?? defaultForKind,
    });
    return reply.code(201).send({ data: created });
  });

  app.patch<{ Params: { entryId: string } }>(
    "/api/v1/journal/entries/:entryId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const body = updateJournalSchema.parse(request.body ?? {});
      const updated = await journalService.updateEntry(
        user.id,
        request.params.entryId,
        body,
      );
      return { data: updated };
    },
  );

  app.delete<{ Params: { entryId: string } }>(
    "/api/v1/journal/entries/:entryId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const res = await journalService.deleteEntry(
        user.id,
        request.params.entryId,
      );
      return { data: res };
    },
  );

  app.post<{ Params: { entryId: string } }>(
    "/api/v1/journal/entries/:entryId/locators/confirm",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const body = confirmLocatorSchema.parse(request.body ?? {});
      const row = await confirmJournalEntryEquivalentLocator(db, user.id, {
        entryId: request.params.entryId,
        ...body,
      });
      return reply.code(201).send({ data: row });
    },
  );

  // --- Unified Work Journal & Community Projections ---
  app.get<{ Params: { workType: string; workId: string } }>(
    "/api/v1/works/:workType/:workId/journal",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const items = await journalService.projectWorkJournal(
        user.id,
        request.params.workType,
        request.params.workId,
      );
      return { data: items };
    },
  );

  app.get<{
    Params: { workType: string; workId: string };
    Querystring: { limit?: string; offset?: string };
  }>("/api/v1/works/:workType/:workId/community", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    await assertWorkAccessible(
      user.id,
      request.params.workType,
      request.params.workId,
    );
    const [reviews, quotes] = await Promise.all([
      reviewService.listCommunityReviewsForWork(
        user.id,
        request.params.workType,
        request.params.workId,
        {
          limit: request.query.limit ? Number(request.query.limit) : undefined,
          offset: request.query.offset
            ? Number(request.query.offset)
            : undefined,
          prioritizeFollowed: true,
        },
      ),
      reviewService.listCommunityQuotesForWork(
        user.id,
        request.params.workType,
        request.params.workId,
        {
          limit: request.query.limit ? Number(request.query.limit) : undefined,
          offset: request.query.offset
            ? Number(request.query.offset)
            : undefined,
          prioritizeFollowed: true,
        },
      ),
    ]);
    return { data: { reviews, quotes } };
  });

  // --- Cross-media reviews ---
  app.put("/api/v1/reviews", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = upsertReviewSchema.parse(request.body ?? {});
    const existing = await reviewService.getOwnReview(
      user.id,
      body.workType,
      body.workId,
    );
    if (!existing) {
      await assertWorkAccessible(user.id, body.workType, body.workId);
    }
    const prefs = await db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: { defaultVisibilityJson: true },
    });
    const defaultVis = (prefs?.defaultVisibilityJson?.review ?? "app") as
      "private" | "followers" | "app";
    const saved = await reviewService.upsertReview(user.id, {
      ...body,
      visibility: body.visibility ?? defaultVis,
    });
    return { data: saved };
  });

  app.get<{ Params: { workType: string; workId: string } }>(
    "/api/v1/reviews/:workType/:workId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const review = await reviewService.getOwnReview(
        user.id,
        request.params.workType,
        request.params.workId,
      );
      return { data: review ?? null };
    },
  );

  app.delete<{ Params: { reviewId: string } }>(
    "/api/v1/reviews/:reviewId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const res = await reviewService.deleteReview(
        user.id,
        request.params.reviewId,
      );
      return { data: res };
    },
  );

  // --- Canonical Progress & Occurrences ---
  app.get<{
    Querystring: { workType: string; workId: string };
  }>("/api/v1/progress", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const { workType, workId } = z
      .object({
        workType: z.string().min(1).max(64),
        workId: z.string().min(1).max(128),
      })
      .parse(request.query ?? {});
    await assertWorkAccessible(user.id, workType, workId);
    const [record, occurrences, repProgress] = await Promise.all([
      db.query.workConsumptionRecords.findFirst({
        where: and(
          eq(schema.workConsumptionRecords.userId, user.id),
          eq(schema.workConsumptionRecords.workType, workType),
          eq(schema.workConsumptionRecords.workId, workId),
        ),
      }),
      db
        .select()
        .from(schema.consumptionOccurrences)
        .where(
          and(
            eq(schema.consumptionOccurrences.userId, user.id),
            eq(schema.consumptionOccurrences.workType, workType),
            eq(schema.consumptionOccurrences.workId, workId),
            isNull(schema.consumptionOccurrences.dismissedAt),
          ),
        )
        .orderBy(desc(schema.consumptionOccurrences.occurrenceNumber))
        .limit(50),
      db
        .select()
        .from(schema.representationProgress)
        .where(
          and(
            eq(schema.representationProgress.userId, user.id),
            eq(schema.representationProgress.workType, workType),
            eq(schema.representationProgress.workId, workId),
          ),
        )
        .orderBy(desc(schema.representationProgress.updatedAt))
        .limit(20),
    ]);
    return {
      data: {
        record: record ?? null,
        occurrences,
        representations: repProgress,
      },
    };
  });

  app.put("/api/v1/progress", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = progressUpdateInputSchema.parse(request.body ?? {});
    await assertWorkAccessible(user.id, body.workType, body.workId);
    const res = await progressService.recordProgress(user.id, body);
    return { data: res };
  });

  app.post("/api/v1/occurrences/repeat", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = z
      .object({
        workType: z.string().min(1).max(64),
        workId: z.string().min(1).max(128),
        representationId: z.uuid().nullable().optional(),
        editionLabel: z.string().max(256).nullable().optional(),
        notes: z.string().max(10000).nullable().optional(),
      })
      .parse(request.body ?? {});
    await assertWorkAccessible(user.id, body.workType, body.workId);
    const occ = await progressService.startRepeatOccurrence(
      user.id,
      { workType: body.workType, workId: body.workId },
      {
        representationId: body.representationId,
        editionLabel: body.editionLabel,
        notes: body.notes,
      },
    );
    return reply.code(201).send({ data: occ });
  });

  app.post("/api/v1/progress/dismiss-continue", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = z
      .object({
        workType: z.string().min(1).max(64),
        workId: z.string().min(1).max(128),
      })
      .parse(request.body ?? {});
    const updated = await progressService.dismissFromContinue(user.id, body);
    return { data: updated };
  });

  // --- Canonical Consumption Sessions ---
  app.get<{
    Querystring: {
      mediaType?: string;
      workType?: string;
      workId?: string;
      includeDismissed?: string;
      limit?: string;
      offset?: string;
    };
  }>("/api/v1/sessions", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const items = await sessionService.listSessions(user.id, {
      mediaType: request.query.mediaType,
      workType: request.query.workType,
      workId: request.query.workId,
      includeDismissed: request.query.includeDismissed === "true",
      limit: request.query.limit ? Number(request.query.limit) : undefined,
      offset: request.query.offset ? Number(request.query.offset) : undefined,
    });
    return {
      data: items,
      summary: computeOverlapSafeDuration(items),
    };
  });

  app.get<{
    Querystring: { year?: string; month?: string };
  }>("/api/v1/sessions/summary", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const now = new Date();
    const year = Math.min(
      2100,
      Math.max(
        2000,
        Number(request.query.year ?? now.getUTCFullYear()) ||
          now.getUTCFullYear(),
      ),
    );
    const month = Math.min(
      12,
      Math.max(
        1,
        Number(request.query.month ?? now.getUTCMonth() + 1) ||
          now.getUTCMonth() + 1,
      ),
    );
    const prefs = await db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: { timezone: true },
    });
    const timezone = prefs?.timezone ?? "UTC";
    const yearPrefix = `${year}-`;
    const monthPrefix = `${year}-${String(month).padStart(2, "0")}-`;
    const yearStart = new Date(Date.UTC(year - 1, 11, 30));
    const yearEnd = new Date(Date.UTC(year + 1, 0, 2));

    const client = (
      db as unknown as {
        $client: {
          query: <T = Record<string, unknown>>(
            sqlText: string,
            params?: unknown[],
          ) => Promise<{ rows: T[] }>;
        };
      }
    ).$client;

    const [dailyRes, mediaRes, sourceRes, worksRes, journalRes] =
      await Promise.all([
        client.query<{
          day: string;
          active_seconds: number;
          session_count: number;
          completed_count: number;
        }>(
          `SELECT to_char(started_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day,
                  COALESCE(SUM(COALESCE(active_duration_seconds, 0)), 0)::int AS active_seconds,
                  COUNT(*)::int AS session_count,
                  COUNT(*) FILTER (WHERE completed_during_session)::int AS completed_count
           FROM consumption_sessions
           WHERE user_id = $1
             AND dismissed_at IS NULL
             AND merged_into_session_id IS NULL
             AND started_at >= $3 AND started_at < $4
             AND to_char(started_at AT TIME ZONE $2, 'YYYY-MM-DD') LIKE $5
           GROUP BY 1
           ORDER BY 1 ASC`,
          [user.id, timezone, yearStart, yearEnd, `${yearPrefix}%`],
        ),
        client.query<{ media_type: string; active_seconds: number }>(
          `SELECT media_type,
                  COALESCE(SUM(COALESCE(active_duration_seconds, 0)), 0)::int AS active_seconds
           FROM consumption_sessions
           WHERE user_id = $1
             AND dismissed_at IS NULL
             AND merged_into_session_id IS NULL
             AND started_at >= $3 AND started_at < $4
             AND to_char(started_at AT TIME ZONE $2, 'YYYY-MM-DD') LIKE $5
           GROUP BY media_type`,
          [user.id, timezone, yearStart, yearEnd, `${monthPrefix}%`],
        ),
        client.query<{ source: string; active_seconds: number }>(
          `SELECT COALESCE(NULLIF(source_app, ''), NULLIF(source_type, ''), 'feylore') AS source,
                  COALESCE(SUM(COALESCE(active_duration_seconds, 0)), 0)::int AS active_seconds
           FROM consumption_sessions
           WHERE user_id = $1
             AND dismissed_at IS NULL
             AND merged_into_session_id IS NULL
             AND started_at >= $3 AND started_at < $4
             AND to_char(started_at AT TIME ZONE $2, 'YYYY-MM-DD') LIKE $5
           GROUP BY 1`,
          [user.id, timezone, yearStart, yearEnd, `${monthPrefix}%`],
        ),
        client.query<{ unique_works: number }>(
          `SELECT COUNT(DISTINCT (work_type || ':' || work_id))::int AS unique_works
           FROM consumption_sessions
           WHERE user_id = $1
             AND dismissed_at IS NULL
             AND merged_into_session_id IS NULL
             AND started_at >= $3 AND started_at < $4
             AND to_char(started_at AT TIME ZONE $2, 'YYYY-MM-DD') LIKE $5`,
          [user.id, timezone, yearStart, yearEnd, `${monthPrefix}%`],
        ),
        client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM journal_entries
           WHERE user_id = $1
             AND created_at >= $3 AND created_at < $4
             AND to_char(created_at AT TIME ZONE $2, 'YYYY-MM-DD') LIKE $5`,
          [user.id, timezone, yearStart, yearEnd, `${monthPrefix}%`],
        ),
      ]);

    const dailyHeatmap = dailyRes.rows.map((r) => ({
      date: r.day,
      activeSeconds: r.active_seconds,
      sessionCount: r.session_count,
      completedCount: r.completed_count,
    }));

    let monthTotalSeconds = 0;
    let monthCompleted = 0;
    let monthDays = 0;
    let longestDayDate: string | null = null;
    let longestDaySeconds = 0;
    for (const d of dailyHeatmap) {
      if (!d.date.startsWith(monthPrefix)) continue;
      monthDays += 1;
      monthTotalSeconds += d.activeSeconds;
      monthCompleted += d.completedCount;
      if (d.activeSeconds > longestDaySeconds) {
        longestDaySeconds = d.activeSeconds;
        longestDayDate = d.date;
      }
    }

    const byMediaType: Record<string, number> = {};
    for (const r of mediaRes.rows) byMediaType[r.media_type] = r.active_seconds;
    const bySourceApp: Record<string, number> = {};
    for (const r of sourceRes.rows) bySourceApp[r.source] = r.active_seconds;

    void localDayKey;
    return {
      data: {
        year,
        month,
        timezone,
        dailyHeatmap,
        monthSummary: {
          month,
          totalActiveSeconds: monthTotalSeconds,
          activeDays: monthDays,
          uniqueWorks: worksRes.rows[0]?.unique_works ?? 0,
          completedCount: monthCompleted,
          journalEntriesCount: journalRes.rows[0]?.cnt ?? 0,
          longestDayDate,
          longestDaySeconds,
          byMediaType,
          bySourceApp,
        },
      },
    };
  });

  app.post("/api/v1/sessions/heartbeat", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = sessionHeartbeatInputSchema.parse(request.body ?? {});
    if (body.workType && body.workId) {
      await assertWorkAccessible(user.id, body.workType, body.workId);
    }
    const session = await sessionService.recordHeartbeat(user.id, body);
    if (session) {
      await sessionService.syncSessionStatFact(user.id, session.id);
    }
    return { data: session };
  });

  app.post("/api/v1/sessions/manual", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = manualSessionInputSchema.parse(request.body ?? {});
    await assertWorkAccessible(user.id, body.workType, body.workId);
    const session = await sessionService.createManualSession(user.id, body);
    await sessionService.syncSessionStatFact(user.id, session.id);
    return reply.code(201).send({ data: session });
  });

  app.patch<{ Params: { sessionId: string } }>(
    "/api/v1/sessions/:sessionId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const body = editSessionInputSchema.parse(request.body ?? {});
      const updated = await sessionService.editSession(
        user.id,
        request.params.sessionId,
        body,
      );
      await sessionService.syncSessionStatFact(user.id, updated.id);
      return { data: updated };
    },
  );

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/sessions/:sessionId/dismiss",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const body = z
        .object({ reason: z.string().max(500).optional() })
        .parse(request.body ?? {});
      const updated = await sessionService.dismissSession(
        user.id,
        request.params.sessionId,
        body.reason,
      );
      await sessionService.syncSessionStatFact(user.id, updated.id);
      if (updated.externalRecordId) {
        await syncEngine.recordTombstone({
          userId: user.id,
          recordKind: "session",
          sourceType: updated.sourceType,
          connectionId: updated.connectionId,
          externalRecordId: updated.externalRecordId,
        });
      }
      return { data: updated };
    },
  );

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/sessions/:sessionId/restore",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const updated = await sessionService.restoreSession(
        user.id,
        request.params.sessionId,
      );
      await sessionService.syncSessionStatFact(user.id, updated.id);
      return { data: updated };
    },
  );

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/sessions/:sessionId/reassign",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const body = z
        .object({ occurrenceId: z.uuid().nullable() })
        .parse(request.body ?? {});
      const updated = await sessionService.reassignOccurrence(
        user.id,
        request.params.sessionId,
        body.occurrenceId,
      );
      return { data: updated };
    },
  );

  app.post("/api/v1/sessions/merge", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = z
      .object({ sessionIds: z.array(z.uuid()).min(2).max(20) })
      .parse(request.body ?? {});
    const merged = await sessionService.mergeSessions(user.id, body.sessionIds);
    await sessionService.syncSessionStatFact(user.id, merged.id);
    return { data: merged };
  });

  app.post<{ Params: { sessionId: string } }>(
    "/api/v1/sessions/:sessionId/split",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const body = z
        .object({ splitAt: z.string().datetime({ offset: true }) })
        .parse(request.body ?? {});
      const res = await sessionService.splitSession(
        user.id,
        request.params.sessionId,
        body.splitAt,
      );
      await sessionService.syncSessionStatFact(user.id, res.first.id);
      await sessionService.syncSessionStatFact(user.id, res.second.id);
      return { data: res };
    },
  );

  app.delete<{ Params: { sessionId: string } }>(
    "/api/v1/sessions/:sessionId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const res = await sessionService.permanentlyDeleteSession(
        user.id,
        request.params.sessionId,
      );
      if (res.externalRef) {
        await syncEngine.recordTombstone({
          userId: user.id,
          recordKind: "session",
          sourceType: res.externalRef.sourceType,
          connectionId: res.externalRef.connectionId,
          externalRecordId: res.externalRef.externalRecordId,
        });
      }
      return { data: { deletedId: res.deletedId } };
    },
  );

  // --- Progress Sync Engine (adapters, policies, conflicts) ---
  app.get("/api/v1/progress-sync/adapters", async (request) => {
    requireAuth(request);
    return { data: syncEngine.getAdapterRegistry() };
  });

  app.get("/api/v1/progress-sync/policies", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const policies = await db
      .select()
      .from(schema.syncPolicies)
      .where(eq(schema.syncPolicies.userId, user.id));
    return { data: policies };
  });

  app.put("/api/v1/progress-sync/policies", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = syncPolicyPatchSchema.parse(request.body ?? {});
    const saved = await syncEngine.setPolicyDirection({
      userId: user.id,
      adapterKey: body.adapterKey,
      connectionId: body.connectionId,
      appCredentialId: body.appCredentialId,
      category: body.category as SyncCategory,
      direction: body.direction as SyncDirection,
    });
    return { data: saved };
  });

  app.get("/api/v1/progress-sync/conflicts", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const conflicts = await syncEngine.listOpenConflicts(user.id);
    return { data: conflicts };
  });

  app.post<{ Params: { conflictId: string } }>(
    "/api/v1/progress-sync/conflicts/:conflictId/resolve",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const body = z
        .object({
          resolution: z.enum([
            "resolved_server",
            "resolved_external",
            "kept_both",
            "new_occurrence",
            "dismissed",
          ]),
        })
        .parse(request.body ?? {});
      const updated = await syncEngine.resolveConflict(
        user.id,
        request.params.conflictId,
        body.resolution,
      );
      return { data: updated };
    },
  );
}
