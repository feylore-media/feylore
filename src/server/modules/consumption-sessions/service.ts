import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError } from "../../../shared/errors.js";
import {
  deriveCanonicalTotalProgression,
  type CanonicalLocator,
} from "../../../shared/locator/index.js";
import type {
  EditSessionInput,
  ManualSessionInput,
  OverlapSafeDurationSummary,
  SessionHeartbeatInput,
  WorkSnapshot,
} from "../../../shared/consumption.js";
import { generateId } from "../../security/crypto.js";

const INTERVAL_MERGE_GAP_MS = 15_000;
const DEFAULT_MAX_HEARTBEAT_ACTIVE_SECONDS = 120;

export interface SessionWithIntervals {
  session: typeof schema.consumptionSessions.$inferSelect;
  intervals: Array<typeof schema.consumptionSessionIntervals.$inferSelect>;
}

/**
 * Pure overlap-honest duration calculator.
 * - Uses exact interval union for sessions carrying `exact_intervals`.
 * - Never fabricates precision when overlapping records are `aggregate_only` or `unknown`.
 */
export function computeOverlapSafeDuration(
  items: SessionWithIntervals[],
): OverlapSafeDurationSummary {
  const exactRanges: Array<{ start: number; end: number }> = [];
  let rawActiveSeconds = 0;
  let unknownDurationSessionCount = 0;
  let aggregateSeconds = 0;
  let hasUncertainOverlap = false;

  const activeSpans: Array<{
    start: number;
    end: number;
    precision: string;
    duration: number;
  }> = [];

  for (const { session, intervals } of items) {
    if (session.dismissedAt || session.mergedIntoSessionId) continue;

    if (session.activeDurationSeconds == null) {
      unknownDurationSessionCount += 1;
      continue;
    }

    rawActiveSeconds += session.activeDurationSeconds;
    const sStart = session.startedAt.getTime();
    const sEnd = session.endedAt
      ? session.endedAt.getTime()
      : sStart + session.activeDurationSeconds * 1000;
    activeSpans.push({
      start: sStart,
      end: Math.max(sStart, sEnd),
      precision: session.intervalPrecision,
      duration: session.activeDurationSeconds,
    });

    if (
      session.intervalPrecision === "exact_intervals" &&
      intervals.length > 0
    ) {
      for (const iv of intervals) {
        if (iv.activeSeconds > 0) {
          const ivStart = iv.startedAt.getTime();
          const ivEnd = Math.max(ivStart, iv.endedAt.getTime());
          const spanMs = ivEnd - ivStart;
          const activeMs = iv.activeSeconds * 1000;
          // If the elapsed window exceeds activeSeconds beyond 1s rounding tolerance,
          // the exact placement of active time inside [ivStart, ivEnd] is UNCERTAIN.
          // Do NOT fabricate placement at [ivStart, ivStart + activeMs]!
          if (spanMs > activeMs + 1000) {
            aggregateSeconds += iv.activeSeconds;
            hasUncertainOverlap = true;
          } else {
            exactRanges.push({
              start: ivStart,
              end: ivEnd,
            });
          }
        }
      }
    } else {
      aggregateSeconds += session.activeDurationSeconds;
    }
  }

  // Merge exact intervals
  exactRanges.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const r of exactRanges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) {
      last.end = Math.max(last.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }
  const exactUnionSeconds = Math.round(
    merged.reduce((acc, r) => acc + Math.max(0, r.end - r.start), 0) / 1000,
  );

  // Detect whether any aggregate/unknown-interval session overlaps another session
  for (let i = 0; i < activeSpans.length; i++) {
    const a = activeSpans[i]!;
    if (a.precision === "exact_intervals") continue;
    for (let j = 0; j < activeSpans.length; j++) {
      if (i === j) continue;
      const b = activeSpans[j]!;
      if (a.start < b.end && b.start < a.end) {
        hasUncertainOverlap = true;
        break;
      }
    }
    if (hasUncertainOverlap) break;
  }

  const maxPossible = exactUnionSeconds + aggregateSeconds;
  const minPossible = hasUncertainOverlap
    ? Math.max(
        exactUnionSeconds,
        aggregateSeconds > 0 ? Math.min(aggregateSeconds, maxPossible) : 0,
        activeSpans.reduce((m, s) => Math.max(m, s.duration), 0),
      )
    : maxPossible;

  return {
    rawActiveSeconds,
    exactUnionSeconds,
    uniqueActiveSecondsMin: minPossible,
    uniqueActiveSecondsMax: maxPossible,
    hasUncertainOverlap,
    unknownDurationSessionCount,
  };
}

export class ConsumptionSessionService {
  constructor(private readonly db: Database) {}

  /**
   * Ingest a native client heartbeat and consolidate contiguous same-speed
   * active segments into compact `consumption_session_intervals` rows.
   * Seeks/buffers/speed changes split cleanly into separate intervals and NEVER
   * inflate active duration.
   */
  async recordHeartbeat(
    userId: string,
    input: SessionHeartbeatInput,
    options?: {
      workSnapshot?: WorkSnapshot | null;
      maxActiveSeconds?: number;
      checkPreference?: boolean;
    },
  ) {
    if (options?.checkPreference !== false) {
      const prefs = await this.db.query.userPreferences.findFirst({
        where: eq(schema.userPreferences.userId, userId),
        columns: { sessionRecordingEnabled: true },
      });
      if (prefs && prefs.sessionRecordingEnabled === false) {
        return null;
      }
    }

    const start = new Date(input.startedAt);
    const end = new Date(input.endedAt);
    const cap =
      options?.maxActiveSeconds ?? DEFAULT_MAX_HEARTBEAT_ACTIVE_SECONDS;
    const safeActive = input.isSeekOrBuffer
      ? 0
      : Math.max(0, Math.min(cap, Math.floor(input.activeSeconds)));
    const safeContent = Math.round(safeActive * input.playbackSpeed);
    const now = new Date();

    let session = input.sessionId
      ? await this.db.query.consumptionSessions.findFirst({
          where: and(
            eq(schema.consumptionSessions.id, input.sessionId),
            eq(schema.consumptionSessions.userId, userId),
          ),
        })
      : undefined;

    if (
      session &&
      input.idempotencyKey &&
      session.lastHeartbeatIdempotencyKey === input.idempotencyKey
    ) {
      return session;
    }

    const startProg = input.startLocator
      ? deriveCanonicalTotalProgression(input.startLocator)
      : null;
    const endProg = input.endLocator
      ? deriveCanonicalTotalProgression(input.endLocator)
      : null;

    if (!session) {
      const [created] = await this.db
        .insert(schema.consumptionSessions)
        .values({
          id: input.sessionId ?? generateId(),
          userId,
          mediaType: input.mediaType,
          workType: input.workType,
          workId: input.workId,
          representationId: input.representationId ?? null,
          occurrenceId: input.occurrenceId ?? null,
          status: "qualified",
          startedAt: start,
          endedAt: end,
          elapsedSeconds: Math.max(
            0,
            Math.round((end.getTime() - start.getTime()) / 1000),
          ),
          activeDurationSeconds: safeActive,
          contentDurationConsumedSeconds: safeContent,
          intervalPrecision: "exact_intervals",
          startingLocatorJson: (input.startLocator ??
            null) as unknown as Record<string, unknown> | null,
          endingLocatorJson: (input.endLocator ?? null) as unknown as Record<
            string,
            unknown
          > | null,
          startingProgress: startProg,
          endingProgress: endProg,
          progressDelta:
            startProg != null && endProg != null ? endProg - startProg : null,
          completedDuringSession: Boolean(input.completedDuringSession),
          sourceType: "feylore",
          sourceApp: input.sourceApp ?? null,
          deviceId: input.deviceId ?? null,
          clientId: input.clientId ?? null,
          provenance: "observed",
          lastHeartbeatAt: now,
          lastHeartbeatIdempotencyKey: input.idempotencyKey ?? null,
          workSnapshotJson:
            (options?.workSnapshot as unknown as Record<string, unknown>) ??
            null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      session = created!;
    }

    if (safeActive > 0) {
      const lastInterval =
        await this.db.query.consumptionSessionIntervals.findFirst({
          where: eq(schema.consumptionSessionIntervals.sessionId, session.id),
          orderBy: desc(schema.consumptionSessionIntervals.endedAt),
        });

      const canMerge =
        lastInterval &&
        !input.isSeekOrBuffer &&
        Math.abs(lastInterval.playbackSpeed - input.playbackSpeed) < 0.001 &&
        start.getTime() - lastInterval.endedAt.getTime() <=
          INTERVAL_MERGE_GAP_MS &&
        start.getTime() >= lastInterval.startedAt.getTime();

      if (canMerge && lastInterval) {
        await this.db
          .update(schema.consumptionSessionIntervals)
          .set({
            endedAt: end,
            activeSeconds: lastInterval.activeSeconds + safeActive,
            contentSeconds: lastInterval.contentSeconds + safeContent,
            endProgress: endProg ?? lastInterval.endProgress,
            endContentSeconds:
              input.endContentSeconds ?? lastInterval.endContentSeconds,
            idempotencyKey: input.idempotencyKey ?? lastInterval.idempotencyKey,
          })
          .where(eq(schema.consumptionSessionIntervals.id, lastInterval.id));
      } else {
        await this.db.insert(schema.consumptionSessionIntervals).values({
          id: generateId(),
          sessionId: session.id,
          startedAt: start,
          endedAt: end,
          activeSeconds: safeActive,
          contentSeconds: safeContent,
          playbackSpeed: input.playbackSpeed,
          startProgress: startProg,
          endProgress: endProg,
          startContentSeconds: input.startContentSeconds ?? null,
          endContentSeconds: input.endContentSeconds ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          createdAt: now,
        });
      }
    }

    // Recompute session totals from intervals
    const allIntervals = await this.db
      .select()
      .from(schema.consumptionSessionIntervals)
      .where(eq(schema.consumptionSessionIntervals.sessionId, session.id))
      .orderBy(asc(schema.consumptionSessionIntervals.startedAt));

    const totalActive = allIntervals.reduce(
      (sum, iv) => sum + iv.activeSeconds,
      0,
    );
    const totalContent = allIntervals.reduce(
      (sum, iv) => sum + iv.contentSeconds,
      0,
    );
    const nextStart = allIntervals[0]?.startedAt ?? session.startedAt;
    const nextEnd =
      end.getTime() > (session.endedAt?.getTime() ?? 0)
        ? end
        : (session.endedAt ?? end);
    const nextStartProg = session.startingProgress ?? startProg;
    const nextEndProg = endProg ?? session.endingProgress;

    const [updated] = await this.db
      .update(schema.consumptionSessions)
      .set({
        startedAt: nextStart,
        endedAt: nextEnd,
        elapsedSeconds: Math.max(
          0,
          Math.round((nextEnd.getTime() - nextStart.getTime()) / 1000),
        ),
        activeDurationSeconds: totalActive,
        contentDurationConsumedSeconds: totalContent,
        intervalPrecision: "exact_intervals",
        endingLocatorJson: (input.endLocator ??
          session.endingLocatorJson) as unknown as Record<
          string,
          unknown
        > | null,
        endingProgress: nextEndProg,
        progressDelta:
          nextStartProg != null && nextEndProg != null
            ? nextEndProg - nextStartProg
            : session.progressDelta,
        completedDuringSession:
          session.completedDuringSession ||
          Boolean(input.completedDuringSession),
        lastHeartbeatAt: now,
        lastHeartbeatIdempotencyKey:
          input.idempotencyKey ?? session.lastHeartbeatIdempotencyKey,
        updatedAt: now,
      })
      .where(eq(schema.consumptionSessions.id, session.id))
      .returning();

    return updated!;
  }

  async createManualSession(
    userId: string,
    input: ManualSessionInput,
    workSnapshot?: WorkSnapshot | null,
  ) {
    const start = new Date(input.startedAt);
    const end = input.endedAt ? new Date(input.endedAt) : null;
    const startProg = input.startingLocator
      ? deriveCanonicalTotalProgression(input.startingLocator)
      : null;
    const endProg = input.endingLocator
      ? deriveCanonicalTotalProgression(input.endingLocator)
      : null;
    const now = new Date();

    const [created] = await this.db
      .insert(schema.consumptionSessions)
      .values({
        id: generateId(),
        userId,
        mediaType: input.mediaType,
        workType: input.workType,
        workId: input.workId,
        representationId: input.representationId ?? null,
        occurrenceId: input.occurrenceId ?? null,
        status: "manual",
        startedAt: start,
        endedAt: end,
        elapsedSeconds: end
          ? Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000))
          : null,
        activeDurationSeconds: input.activeDurationSeconds ?? null,
        contentDurationConsumedSeconds:
          input.contentDurationConsumedSeconds ??
          input.activeDurationSeconds ??
          null,
        intervalPrecision:
          input.activeDurationSeconds != null ? "aggregate_only" : "unknown",
        startingLocatorJson: (input.startingLocator ??
          null) as unknown as Record<string, unknown> | null,
        endingLocatorJson: (input.endingLocator ?? null) as unknown as Record<
          string,
          unknown
        > | null,
        startingProgress: startProg,
        endingProgress: endProg,
        progressDelta:
          startProg != null && endProg != null ? endProg - startProg : null,
        completedDuringSession: input.completedDuringSession,
        sourceType: "manual",
        sourceApp: input.sourceApp ?? null,
        provenance: "manual",
        notes: input.notes ?? null,
        workSnapshotJson:
          (workSnapshot as unknown as Record<string, unknown>) ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return created!;
  }

  /**
   * User-owned session correction.
   * Captures immutable `originalValuesJson` on first edit and sets `provenance = 'corrected'`.
   * NEVER mutates current resume positions or historical completions.
   */
  async editSession(
    userId: string,
    sessionId: string,
    input: EditSessionInput,
  ) {
    const existing = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Consumption session not found");

    const originalValues = existing.originalValuesJson ?? {
      startedAt: existing.startedAt.toISOString(),
      endedAt: existing.endedAt?.toISOString() ?? null,
      activeDurationSeconds: existing.activeDurationSeconds,
      contentDurationConsumedSeconds: existing.contentDurationConsumedSeconds,
      startingLocatorJson: existing.startingLocatorJson,
      endingLocatorJson: existing.endingLocatorJson,
      occurrenceId: existing.occurrenceId,
      sourceApp: existing.sourceApp,
      notes: existing.notes,
    };

    const nextStart = input.startedAt
      ? new Date(input.startedAt)
      : existing.startedAt;
    const nextEnd =
      input.endedAt !== undefined
        ? input.endedAt
          ? new Date(input.endedAt)
          : null
        : existing.endedAt;
    const nextStartLoc =
      input.startingLocator !== undefined
        ? input.startingLocator
        : (existing.startingLocatorJson as CanonicalLocator | null);
    const nextEndLoc =
      input.endingLocator !== undefined
        ? input.endingLocator
        : (existing.endingLocatorJson as CanonicalLocator | null);
    const startProg = nextStartLoc
      ? deriveCanonicalTotalProgression(nextStartLoc)
      : existing.startingProgress;
    const endProg = nextEndLoc
      ? deriveCanonicalTotalProgression(nextEndLoc)
      : existing.endingProgress;

    const [updated] = await this.db
      .update(schema.consumptionSessions)
      .set({
        startedAt: nextStart,
        endedAt: nextEnd,
        elapsedSeconds: nextEnd
          ? Math.max(
              0,
              Math.round((nextEnd.getTime() - nextStart.getTime()) / 1000),
            )
          : null,
        activeDurationSeconds:
          input.activeDurationSeconds !== undefined
            ? input.activeDurationSeconds
            : existing.activeDurationSeconds,
        contentDurationConsumedSeconds:
          input.contentDurationConsumedSeconds !== undefined
            ? input.contentDurationConsumedSeconds
            : existing.contentDurationConsumedSeconds,
        startingLocatorJson: nextStartLoc as unknown as Record<
          string,
          unknown
        > | null,
        endingLocatorJson: nextEndLoc as unknown as Record<
          string,
          unknown
        > | null,
        startingProgress: startProg,
        endingProgress: endProg,
        progressDelta:
          startProg != null && endProg != null ? endProg - startProg : null,
        occurrenceId:
          input.occurrenceId !== undefined
            ? input.occurrenceId
            : existing.occurrenceId,
        sourceApp:
          input.sourceApp !== undefined ? input.sourceApp : existing.sourceApp,
        notes: input.notes !== undefined ? input.notes : existing.notes,
        provenance: "corrected",
        originalValuesJson: originalValues as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(schema.consumptionSessions.id, sessionId))
      .returning();

    return updated!;
  }

  async dismissSession(userId: string, sessionId: string, reason?: string) {
    const existing = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Consumption session not found");

    const now = new Date();
    const [updated] = await this.db
      .update(schema.consumptionSessions)
      .set({
        dismissedAt: now,
        dismissedReason: reason ?? null,
        updatedAt: now,
      })
      .where(eq(schema.consumptionSessions.id, sessionId))
      .returning();

    return updated!;
  }

  async restoreSession(userId: string, sessionId: string) {
    const existing = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Consumption session not found");

    const [updated] = await this.db
      .update(schema.consumptionSessions)
      .set({
        dismissedAt: null,
        dismissedReason: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.consumptionSessions.id, sessionId))
      .returning();

    return updated!;
  }

  /**
   * Genuine permanent deletion: removes session row, cascades intervals, and
   * deletes the deterministic `user_stat_facts` entry — retaining ZERO personal
   * content. Callers handling externally sourced records write a minimal
   * anonymized deduplication marker in `external_sync_tombstones`.
   */
  async permanentlyDeleteSession(userId: string, sessionId: string) {
    const existing = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Consumption session not found");

    await this.db
      .delete(schema.userStatFacts)
      .where(
        and(
          eq(schema.userStatFacts.userId, userId),
          eq(schema.userStatFacts.source, "consumption_session"),
          eq(schema.userStatFacts.sourceKey, sessionId),
        ),
      );

    await this.db
      .delete(schema.consumptionSessions)
      .where(
        and(
          eq(schema.consumptionSessions.id, sessionId),
          eq(schema.consumptionSessions.userId, userId),
        ),
      );

    return {
      deletedId: sessionId,
      externalRef: existing.externalRecordId
        ? {
            sourceType: existing.sourceType,
            connectionId: existing.connectionId,
            externalRecordId: existing.externalRecordId,
          }
        : null,
    };
  }

  /**
   * Reassign a session to a different consumption occurrence (owner-only).
   */
  async reassignOccurrence(
    userId: string,
    sessionId: string,
    occurrenceId: string | null,
  ) {
    const existing = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Consumption session not found");

    const [updated] = await this.db
      .update(schema.consumptionSessions)
      .set({
        occurrenceId,
        provenance: "corrected",
        updatedAt: new Date(),
      })
      .where(eq(schema.consumptionSessions.id, sessionId))
      .returning();
    return updated!;
  }

  /**
   * Losslessly merge two or more sessions for the same Work into a primary
   * session, preserving source intervals and marking superseded rows via
   * `mergedIntoSessionId` (never silently deleting provenance).
   */
  async mergeSessions(userId: string, sessionIds: string[]) {
    if (sessionIds.length < 2) {
      throw new NotFoundError("At least two sessions are required to merge");
    }
    const rows = await this.db
      .select()
      .from(schema.consumptionSessions)
      .where(
        and(
          eq(schema.consumptionSessions.userId, userId),
          inArray(schema.consumptionSessions.id, sessionIds),
        ),
      )
      .orderBy(asc(schema.consumptionSessions.startedAt));
    if (rows.length < 2) {
      throw new NotFoundError("Matching sessions not found for merge");
    }

    const primary = rows[0]!;
    const others = rows.slice(1);
    const now = new Date();
    const earliest = rows[0]!.startedAt;
    const latest = rows.reduce<Date | null>((max, r) => {
      const candidate = r.endedAt ?? r.startedAt;
      if (!max || candidate.getTime() > max.getTime()) return candidate;
      return max;
    }, null);

    const anyUnknown = rows.some((r) => r.activeDurationSeconds == null);
    const totalActive = anyUnknown
      ? null
      : rows.reduce((sum, r) => sum + (r.activeDurationSeconds ?? 0), 0);
    const totalContent = rows.some(
      (r) => r.contentDurationConsumedSeconds == null,
    )
      ? null
      : rows.reduce(
          (sum, r) => sum + (r.contentDurationConsumedSeconds ?? 0),
          0,
        );

    // Move intervals onto primary session
    await this.db
      .update(schema.consumptionSessionIntervals)
      .set({ sessionId: primary.id })
      .where(
        inArray(
          schema.consumptionSessionIntervals.sessionId,
          others.map((o) => o.id),
        ),
      );

    const [updatedPrimary] = await this.db
      .update(schema.consumptionSessions)
      .set({
        startedAt: earliest,
        endedAt: latest,
        elapsedSeconds: latest
          ? Math.max(
              0,
              Math.round((latest.getTime() - earliest.getTime()) / 1000),
            )
          : null,
        activeDurationSeconds: totalActive,
        contentDurationConsumedSeconds: totalContent,
        completedDuringSession: rows.some((r) => r.completedDuringSession),
        endingLocatorJson: rows[rows.length - 1]!.endingLocatorJson,
        endingProgress: rows[rows.length - 1]!.endingProgress,
        provenance: "corrected",
        updatedAt: now,
      })
      .where(eq(schema.consumptionSessions.id, primary.id))
      .returning();

    await this.db
      .update(schema.consumptionSessions)
      .set({ mergedIntoSessionId: primary.id, updatedAt: now })
      .where(
        inArray(
          schema.consumptionSessions.id,
          others.map((o) => o.id),
        ),
      );

    // Remove superseded session stats facts
    await this.db.delete(schema.userStatFacts).where(
      and(
        eq(schema.userStatFacts.userId, userId),
        eq(schema.userStatFacts.source, "consumption_session"),
        inArray(
          schema.userStatFacts.sourceKey,
          others.map((o) => o.id),
        ),
      ),
    );

    return updatedPrimary!;
  }

  /**
   * Split a session at a specified timestamp into two sessions, preserving
   * `splitFromSessionId` lineage and partitioning any exact intervals honestly.
   */
  async splitSession(userId: string, sessionId: string, splitAtIso: string) {
    const existing = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Consumption session not found");

    const splitAt = new Date(splitAtIso);
    const intervals = await this.db
      .select()
      .from(schema.consumptionSessionIntervals)
      .where(eq(schema.consumptionSessionIntervals.sessionId, sessionId))
      .orderBy(asc(schema.consumptionSessionIntervals.startedAt));

    const firstIntervals = intervals.filter(
      (iv) => iv.startedAt.getTime() < splitAt.getTime(),
    );
    const secondIntervals = intervals.filter(
      (iv) => iv.startedAt.getTime() >= splitAt.getTime(),
    );

    const now = new Date();
    const newId = generateId();
    const firstActive =
      intervals.length > 0
        ? firstIntervals.reduce((s, iv) => s + iv.activeSeconds, 0)
        : null;
    const secondActive =
      intervals.length > 0
        ? secondIntervals.reduce((s, iv) => s + iv.activeSeconds, 0)
        : null;

    const [first] = await this.db
      .update(schema.consumptionSessions)
      .set({
        endedAt: splitAt,
        elapsedSeconds: Math.max(
          0,
          Math.round((splitAt.getTime() - existing.startedAt.getTime()) / 1000),
        ),
        activeDurationSeconds: firstActive,
        provenance: "corrected",
        updatedAt: now,
      })
      .where(eq(schema.consumptionSessions.id, sessionId))
      .returning();

    const [second] = await this.db
      .insert(schema.consumptionSessions)
      .values({
        id: newId,
        userId,
        mediaType: existing.mediaType,
        workType: existing.workType,
        workId: existing.workId,
        occurrenceId: existing.occurrenceId,
        manifestationId: existing.manifestationId,
        representationId: existing.representationId,
        editionId: existing.editionId,
        status: existing.status,
        startedAt: splitAt,
        endedAt: existing.endedAt,
        elapsedSeconds: existing.endedAt
          ? Math.max(
              0,
              Math.round(
                (existing.endedAt.getTime() - splitAt.getTime()) / 1000,
              ),
            )
          : null,
        activeDurationSeconds: secondActive,
        contentDurationConsumedSeconds: null,
        intervalPrecision: intervals.length > 0 ? "exact_intervals" : "unknown",
        startingLocatorJson: null,
        endingLocatorJson: existing.endingLocatorJson,
        sourceType: existing.sourceType,
        sourceApp: existing.sourceApp,
        deviceId: existing.deviceId,
        clientId: existing.clientId,
        provenance: "corrected",
        splitFromSessionId: existing.id,
        workSnapshotJson: existing.workSnapshotJson,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (secondIntervals.length > 0) {
      await this.db
        .update(schema.consumptionSessionIntervals)
        .set({ sessionId: newId })
        .where(
          inArray(
            schema.consumptionSessionIntervals.id,
            secondIntervals.map((iv) => iv.id),
          ),
        );
    }

    return { first: first!, second: second! };
  }

  /**
   * Deterministically upsert or remove the `user_stat_facts` row for a session.
   */
  async syncSessionStatFact(userId: string, sessionId: string) {
    const session = await this.db.query.consumptionSessions.findFirst({
      where: and(
        eq(schema.consumptionSessions.id, sessionId),
        eq(schema.consumptionSessions.userId, userId),
      ),
    });

    if (
      !session ||
      session.dismissedAt ||
      session.mergedIntoSessionId ||
      session.activeDurationSeconds == null ||
      session.activeDurationSeconds <= 0
    ) {
      await this.db
        .delete(schema.userStatFacts)
        .where(
          and(
            eq(schema.userStatFacts.userId, userId),
            eq(schema.userStatFacts.source, "consumption_session"),
            eq(schema.userStatFacts.sourceKey, sessionId),
          ),
        );
      return;
    }

    await this.db
      .insert(schema.userStatFacts)
      .values({
        id: generateId(),
        userId,
        kind: "session",
        mediaType: session.mediaType,
        subjectType: session.workType,
        subjectId: session.workId,
        occurredAt: session.startedAt,
        value: session.activeDurationSeconds,
        unit: "seconds",
        snapshot: (session.workSnapshotJson ?? {
          snapshotVersion: 1,
          title: `${session.workType}:${session.workId}`,
          creators: [],
          genres: [],
        }) as Record<string, unknown>,
        visibility: session.visibility,
        source: "consumption_session",
        sourceKey: session.id,
        createdAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          schema.userStatFacts.userId,
          schema.userStatFacts.kind,
          schema.userStatFacts.source,
          schema.userStatFacts.sourceKey,
        ],
        set: {
          occurredAt: session.startedAt,
          value: session.activeDurationSeconds,
          visibility: session.visibility,
        },
      });
  }

  async listSessions(
    userId: string,
    filters?: {
      mediaType?: string;
      workType?: string;
      workId?: string;
      includeDismissed?: boolean;
      limit?: number;
      offset?: number;
    },
  ): Promise<SessionWithIntervals[]> {
    const conditions = [
      eq(schema.consumptionSessions.userId, userId),
      isNull(schema.consumptionSessions.mergedIntoSessionId),
    ];
    if (!filters?.includeDismissed) {
      conditions.push(isNull(schema.consumptionSessions.dismissedAt));
    }
    if (filters?.mediaType) {
      conditions.push(
        eq(schema.consumptionSessions.mediaType, filters.mediaType),
      );
    }
    if (filters?.workType) {
      conditions.push(
        eq(schema.consumptionSessions.workType, filters.workType),
      );
    }
    if (filters?.workId) {
      conditions.push(eq(schema.consumptionSessions.workId, filters.workId));
    }

    const sessions = await this.db
      .select()
      .from(schema.consumptionSessions)
      .where(and(...conditions))
      .orderBy(desc(schema.consumptionSessions.startedAt))
      .limit(Math.min(200, Math.max(1, filters?.limit ?? 50)))
      .offset(Math.max(0, filters?.offset ?? 0));

    if (sessions.length === 0) return [];
    const ids = sessions.map((s) => s.id);
    const intervalRows = await this.db
      .select()
      .from(schema.consumptionSessionIntervals)
      .where(inArray(schema.consumptionSessionIntervals.sessionId, ids))
      .orderBy(asc(schema.consumptionSessionIntervals.startedAt));

    const bySession = new Map<
      string,
      Array<typeof schema.consumptionSessionIntervals.$inferSelect>
    >();
    for (const iv of intervalRows) {
      const list = bySession.get(iv.sessionId) ?? [];
      list.push(iv);
      bySession.set(iv.sessionId, list);
    }

    return sessions.map((session) => ({
      session,
      intervals: bySession.get(session.id) ?? [],
    }));
  }
}
