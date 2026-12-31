import { and, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { statsMediaTypeFromWorkType } from "../../../shared/stats.js";
import { resolveWorkFromRepresentation } from "../reading-progress/resolve-work.js";
import { StatsFactRecorder } from "./facts.js";

export interface StatsBackfillCounts {
  users: number;
  ratings: number;
  completions: number;
  sessions: number;
  plays: number;
}

const READING_COMPLETION_EVENTS = new Set([
  "book.reading_finished",
  "listening.finished",
]);

async function* pageRows<Row>(
  db: Database,
  sql: string,
  parameters: unknown[],
  initial: unknown[],
  cursor: (row: Row) => unknown[],
) {
  let after = initial;
  for (;;) {
    const rows = (await db.$client.query(sql, [...parameters, ...after]))
      .rows as Row[];
    for (const row of rows) yield row;
    if (rows.length < 128) return;
    after = cursor(rows[rows.length - 1]);
  }
}

/**
 * Replays historical state into `user_stat_facts` idempotently.
 * Re-runs are safe: same `(source, source_key)` pairs dedupe.
 * See docs/STATS.md §8.
 */
export async function runStatsBackfill(
  db: Database,
  recorder: StatsFactRecorder,
  userId: string | null,
  signal?: AbortSignal,
): Promise<StatsBackfillCounts> {
  const counts: StatsBackfillCounts = {
    users: 0,
    ratings: 0,
    completions: 0,
    sessions: 0,
    plays: 0,
  };

  for await (const user of pageRows<{ id: string }>(
    db,
    "SELECT id FROM users WHERE ($1::uuid IS NULL OR id=$1) AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT 128",
    [userId],
    [null],
    (row) => [row.id],
  )) {
    signal?.throwIfAborted();
    counts.users += 1;

    type Rating = Pick<
      typeof schema.userRatings.$inferSelect,
      "subjectType" | "subjectId" | "rating" | "createdAt"
    >;
    for await (const rating of pageRows<Rating>(
      db,
      `SELECT subject_type "subjectType",subject_id "subjectId",rating,created_at "createdAt" FROM user_ratings WHERE user_id=$1 AND (subject_type,subject_id)>($2,$3) ORDER BY subject_type,subject_id LIMIT 128`,
      [user.id],
      ["", ""],
      (row) => [row.subjectType, row.subjectId],
    )) {
      signal?.throwIfAborted();
      const wrote = await recorder.recordRated({
        userId: user.id,
        subjectType: rating.subjectType,
        subjectId: rating.subjectId,
        occurredAt: rating.createdAt,
        value: rating.rating,
        unit: "stars",
        ratingScale: 5,
        source: "user_rating",
        sourceKey: `${rating.subjectType}:${rating.subjectId}`,
      });
      if (wrote) counts.ratings += 1;
    }

    type Completion = Pick<
      typeof schema.representationProgress.$inferSelect,
      "id" | "workType" | "workId" | "completedAt"
    >;
    for await (const completion of pageRows<Completion>(
      db,
      `SELECT id,work_type "workType",work_id "workId",completed_at "completedAt" FROM representation_progress WHERE user_id=$1 AND completed_at IS NOT NULL AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT 128`,
      [user.id],
      [null],
      (row) => [row.id],
    )) {
      signal?.throwIfAborted();
      if (!completion.completedAt) continue;
      const mediaType = statsMediaTypeFromWorkType(completion.workType);
      if (!mediaType) continue;
      const wrote = await recorder.record({
        userId: user.id,
        kind: "completed",
        mediaType,
        subjectType: completion.workType,
        subjectId: completion.workId,
        occurredAt: completion.completedAt,
        value: 1,
        unit: "count",
        source: "reading",
        sourceKey: `${completion.workType}:${completion.workId}`,
      });
      if (wrote) counts.completions += 1;
    }

    type Event = Pick<
      typeof schema.activityEvents.$inferSelect,
      "id" | "type" | "subjectType" | "subjectId" | "createdAt"
    >;
    for await (const event of pageRows<Event>(
      db,
      `SELECT id,type,subject_type "subjectType",subject_id "subjectId",created_at "createdAt" FROM activity_events WHERE actor_user_id=$1 AND ($2::timestamptz IS NULL OR (created_at,id)>($2::timestamptz,$3::uuid)) ORDER BY created_at,id LIMIT 128`,
      [user.id],
      [null, null],
      (row) => [row.createdAt, row.id],
    )) {
      signal?.throwIfAborted();
      if (!event.subjectType || !event.subjectId) continue;
      if (event.type === "listening.started") {
        const wrote = await recorder.record({
          userId: user.id,
          kind: "play",
          subjectType: event.subjectType,
          subjectId: event.subjectId,
          occurredAt: event.createdAt,
          value: 1,
          unit: "plays",
          source: "activity",
          sourceKey: `event:${event.id}`,
        });
        if (wrote) counts.plays += 1;
      } else if (READING_COMPLETION_EVENTS.has(event.type)) {
        const exists = await db
          .select({ id: schema.userStatFacts.id })
          .from(schema.userStatFacts)
          .where(
            and(
              eq(schema.userStatFacts.userId, user.id),
              eq(schema.userStatFacts.kind, "completed"),
              eq(schema.userStatFacts.subjectType, event.subjectType),
              eq(schema.userStatFacts.subjectId, event.subjectId),
            ),
          )
          .limit(1);
        if (exists.length > 0) continue;
        const wrote = await recorder.record({
          userId: user.id,
          kind: "completed",
          subjectType: event.subjectType,
          subjectId: event.subjectId,
          occurredAt: event.createdAt,
          value: 1,
          unit: "count",
          source: "activity",
          sourceKey: `event:${event.id}`,
        });
        if (wrote) counts.completions += 1;
      }
    }

    type SessionRow = {
      id: string;
      workType: string;
      workId: string;
      mediaType: string;
      startedAt: Date;
      activeDurationSeconds: number;
      visibility: string;
    };
    for await (const s of pageRows<SessionRow>(
      db,
      `SELECT id,work_type "workType",work_id "workId",media_type "mediaType",started_at "startedAt",active_duration_seconds "activeDurationSeconds",visibility FROM consumption_sessions WHERE user_id=$1 AND dismissed_at IS NULL AND merged_into_session_id IS NULL AND active_duration_seconds > 0 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT 128`,
      [user.id],
      [null],
      (row) => [row.id],
    )) {
      signal?.throwIfAborted();
      const wrote = await recorder.record({
        userId: user.id,
        kind: "session",
        subjectType: s.workType,
        subjectId: s.workId,
        occurredAt: s.startedAt,
        value: s.activeDurationSeconds,
        unit: "seconds",
        visibility: s.visibility === "private" ? "private" : "public",
        source: "consumption_session",
        sourceKey: `${s.id}`,
      });
      if (wrote) counts.sessions += 1;
    }
  }

  return counts;
}
