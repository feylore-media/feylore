import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { ConflictError, NotFoundError } from "../../../shared/errors.js";
import {
  deriveCanonicalTotalProgression,
  normalizeCanonicalLocator,
  replaceCanonicalLocator,
  type CanonicalLocator,
  type MappingQuality,
  type NativeLocatorProvenance,
} from "../../../shared/locator/index.js";
import type {
  OccurrenceStatus,
  ProgressUpdateInput,
  WorkConsumptionStatus,
  WorkSnapshot,
} from "../../../shared/consumption.js";
import { generateId } from "../../security/crypto.js";

const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_COMPLETION_THRESHOLD = 0.99;

export interface WorkRef {
  workType: string;
  workId: string;
}

/**
 * Clamp client observation timestamps that sit excessively far in the future
 * so a misconfigured client clock cannot permanently poison a progress row.
 */
export function clampClockSkew(
  clientObservedAt: Date | null,
  serverNow: Date = new Date(),
): Date | null {
  if (!clientObservedAt) return null;
  const maxAllowed = serverNow.getTime() + MAX_FUTURE_CLOCK_SKEW_MS;
  return clientObservedAt.getTime() > maxAllowed
    ? new Date(maxAllowed)
    : clientObservedAt;
}

/**
 * Strict direct 1-hop equivalent-Work resolver.
 * Only direct `audio_narration_of` / `has_audio_narration` (or explicitly
 * classified `related_edition`) edges with `content_equivalence = 'unabridged_same_text'`
 * qualify. Adaptations, abridgments, translations, revisions, and transitive
 * chains NEVER qualify.
 */
export async function resolveDirectEquivalentWorks(
  db: Database,
  work: WorkRef,
): Promise<WorkRef[]> {
  const rows = await db
    .select({
      sourceType: schema.creativeWorkRelationships.sourceType,
      sourceId: schema.creativeWorkRelationships.sourceId,
      targetType: schema.creativeWorkRelationships.targetType,
      targetId: schema.creativeWorkRelationships.targetId,
      relationshipType: schema.creativeWorkRelationships.relationshipType,
      contentEquivalence: schema.creativeWorkRelationships.contentEquivalence,
    })
    .from(schema.creativeWorkRelationships)
    .where(
      and(
        eq(
          schema.creativeWorkRelationships.contentEquivalence,
          "unabridged_same_text",
        ),
        inArray(schema.creativeWorkRelationships.relationshipType, [
          "audio_narration_of",
          "has_audio_narration",
          "related_edition",
        ]),
        or(
          and(
            eq(schema.creativeWorkRelationships.sourceType, work.workType),
            eq(schema.creativeWorkRelationships.sourceId, work.workId),
          ),
          and(
            eq(schema.creativeWorkRelationships.targetType, work.workType),
            eq(schema.creativeWorkRelationships.targetId, work.workId),
          ),
        ),
      ),
    );

  const seen = new Set<string>();
  const equivalents: WorkRef[] = [];
  for (const r of rows) {
    const isSource =
      r.sourceType === work.workType && r.sourceId === work.workId;
    const other: WorkRef = isSource
      ? { workType: r.targetType, workId: r.targetId }
      : { workType: r.sourceType, workId: r.sourceId };
    const key = `${other.workType}:${other.workId}`;
    if (
      !seen.has(key) &&
      (other.workType !== work.workType || other.workId !== work.workId)
    ) {
      seen.add(key);
      equivalents.push(other);
    }
  }
  return equivalents;
}

export interface ProgressMutationResult {
  outcome: "accepted" | "idempotent" | "stale" | "conflicted";
  progress: typeof schema.representationProgress.$inferSelect;
  occurrenceId: string | null;
}

export class ConsumptionProgressService {
  constructor(private readonly db: Database) {}

  async getRepresentationProgress(
    userId: string,
    work: WorkRef,
    representationId: string | null,
  ) {
    if (representationId) {
      return this.db.query.representationProgress.findFirst({
        where: and(
          eq(schema.representationProgress.userId, userId),
          eq(schema.representationProgress.representationId, representationId),
        ),
      });
    }
    return this.db.query.representationProgress.findFirst({
      where: and(
        eq(schema.representationProgress.userId, userId),
        eq(schema.representationProgress.workType, work.workType),
        eq(schema.representationProgress.workId, work.workId),
        isNull(schema.representationProgress.representationId),
        eq(schema.representationProgress.isFilelessManual, true),
      ),
    });
  }

  /**
   * Authoritative progress ingestion & resume update.
   * - Normalizes CanonicalLocator & strips stale fragments on chapter/page jumps.
   * - Enforces clock-skew clamp & optimistic concurrency (`expectedVersion`).
   * - Approximate mappings NEVER silently overwrite exact native resume positions.
   * - Backward navigation on a completed Work is NON-DESTRUCTIVE (preserves
   *   completed occurrence and completed_at!).
   */
  async recordProgress(
    userId: string,
    input: ProgressUpdateInput,
    options?: {
      connectionId?: string | null;
      externalEventId?: string | null;
      workSnapshot?: WorkSnapshot | null;
      /** Enforce user's progressSyncEnabled preference (default true). */
      checkPreference?: boolean;
    },
  ): Promise<ProgressMutationResult> {
    if (options?.checkPreference !== false) {
      const prefs = await this.db.query.userPreferences.findFirst({
        where: eq(schema.userPreferences.userId, userId),
        columns: { progressSyncEnabled: true },
      });
      if (prefs && prefs.progressSyncEnabled === false) {
        throw new ConflictError("Progress sync is disabled for this account");
      }
    }

    const now = new Date();
    const clampedClientTime = clampClockSkew(
      input.clientUpdatedAt ? new Date(input.clientUpdatedAt) : null,
      now,
    );
    const work: WorkRef = { workType: input.workType, workId: input.workId };
    const representationId = input.representationId ?? null;
    const normalizedLocator = normalizeCanonicalLocator(input.locator);
    const incomingQuality: MappingQuality = input.mappingQuality ?? "exact";

    const existing = await this.getRepresentationProgress(
      userId,
      work,
      representationId,
    );

    // 1. Idempotency check
    if (
      existing &&
      input.idempotencyKey &&
      existing.lastIdempotencyKey === input.idempotencyKey
    ) {
      await this.logObservation(
        userId,
        input,
        normalizedLocator,
        clampedClientTime,
        options?.connectionId ?? null,
        options?.externalEventId ?? null,
        existing.occurrenceId,
        "idempotent",
      );
      return {
        outcome: "idempotent",
        progress: existing,
        occurrenceId: existing.occurrenceId,
      };
    }

    // 2. Optimistic concurrency (`expectedVersion`) for offline reconciliation
    if (
      input.expectedVersion != null &&
      existing &&
      existing.version !== input.expectedVersion
    ) {
      await this.logObservation(
        userId,
        input,
        normalizedLocator,
        clampedClientTime,
        options?.connectionId ?? null,
        options?.externalEventId ?? null,
        existing.occurrenceId,
        "conflicted",
      );
      throw new ConflictError(
        `Progress revision conflict (current version ${existing.version})`,
      );
    }

    // 3. Stale timestamp rejection
    if (existing?.clientUpdatedAt && clampedClientTime) {
      if (clampedClientTime.getTime() < existing.clientUpdatedAt.getTime()) {
        await this.logObservation(
          userId,
          input,
          normalizedLocator,
          clampedClientTime,
          options?.connectionId ?? null,
          options?.externalEventId ?? null,
          existing.occurrenceId,
          "stale",
        );
        return {
          outcome: "stale",
          progress: existing,
          occurrenceId: existing.occurrenceId,
        };
      }
    }

    // 4. Hard guardrail: approximate conversion MUST NOT silently overwrite exact native resume
    if (
      existing &&
      incomingQuality === "approximate" &&
      (existing.mappingQuality === "exact" ||
        existing.mappingQuality === "verified" ||
        existing.mappingQuality === "user_confirmed")
    ) {
      await this.logObservation(
        userId,
        input,
        normalizedLocator,
        clampedClientTime,
        options?.connectionId ?? null,
        options?.externalEventId ?? null,
        existing.occurrenceId,
        "rejected",
      );
      return {
        outcome: "stale",
        progress: existing,
        occurrenceId: existing.occurrenceId,
      };
    }

    // 5. Find or create active occurrence (including direct 1-hop equivalent Work!)
    const occurrenceId = await this.resolveOrCreateOccurrence(
      userId,
      work,
      representationId,
      normalizedLocator,
      input.completed === true,
      input.sourceType,
      options?.connectionId ?? null,
      options?.workSnapshot ?? null,
      now,
    );

    const existingLoc = existing?.locatorJson as CanonicalLocator | undefined;
    const nextLocator = replaceCanonicalLocator(existingLoc, normalizedLocator);
    const progression = deriveCanonicalTotalProgression(nextLocator);
    const isCompleted =
      input.completed === true ||
      (progression != null && progression >= DEFAULT_COMPLETION_THRESHOLD);

    // NON-DESTRUCTIVE backward browsing: never clear existing.completedAt automatically!
    const nextCompletedAt = existing?.completedAt ?? (isCompleted ? now : null);

    let saved: typeof schema.representationProgress.$inferSelect;
    if (existing) {
      const [updated] = await this.db
        .update(schema.representationProgress)
        .set({
          occurrenceId: occurrenceId ?? existing.occurrenceId,
          locatorJson: nextLocator as unknown as Record<string, unknown>,
          nativeProvenanceJson: (input.nativeProvenance ??
            existing.nativeProvenanceJson) as unknown as Record<
            string,
            unknown
          > | null,
          mappingQuality: incomingQuality,
          contentRevision:
            nextLocator.locations.otherLocations?.contentRevision ??
            existing.contentRevision,
          version: existing.version + 1,
          clientUpdatedAt: clampedClientTime ?? existing.clientUpdatedAt,
          completedAt: nextCompletedAt,
          sourceType: input.sourceType,
          sourceApp: input.sourceApp ?? existing.sourceApp,
          connectionId: options?.connectionId ?? existing.connectionId,
          deviceId: input.deviceId ?? existing.deviceId,
          clientId: input.clientId ?? existing.clientId,
          lastIdempotencyKey:
            input.idempotencyKey ?? existing.lastIdempotencyKey,
          workSnapshotJson:
            (options?.workSnapshot as unknown as Record<string, unknown>) ??
            existing.workSnapshotJson,
          updatedAt: now,
        })
        .where(eq(schema.representationProgress.id, existing.id))
        .returning();
      saved = updated!;
    } else {
      const [inserted] = await this.db
        .insert(schema.representationProgress)
        .values({
          id: generateId(),
          userId,
          workType: work.workType,
          workId: work.workId,
          representationId,
          isFilelessManual: representationId === null,
          occurrenceId,
          locatorJson: nextLocator as unknown as Record<string, unknown>,
          nativeProvenanceJson: (input.nativeProvenance ??
            null) as unknown as Record<string, unknown> | null,
          mappingQuality: incomingQuality,
          contentRevision:
            nextLocator.locations.otherLocations?.contentRevision ?? null,
          version: 1,
          clientUpdatedAt: clampedClientTime,
          startedAt: now,
          completedAt: isCompleted ? now : null,
          sourceType: input.sourceType,
          sourceApp: input.sourceApp ?? null,
          connectionId: options?.connectionId ?? null,
          deviceId: input.deviceId ?? null,
          clientId: input.clientId ?? null,
          lastIdempotencyKey: input.idempotencyKey ?? null,
          workSnapshotJson:
            (options?.workSnapshot as unknown as Record<string, unknown>) ??
            null,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (inserted) {
        saved = inserted;
      } else {
        const raced = await this.db.query.representationProgress.findFirst({
          where:
            representationId !== null
              ? and(
                  eq(schema.representationProgress.userId, userId),
                  eq(
                    schema.representationProgress.representationId,
                    representationId,
                  ),
                )
              : and(
                  eq(schema.representationProgress.userId, userId),
                  eq(schema.representationProgress.workType, work.workType),
                  eq(schema.representationProgress.workId, work.workId),
                  isNull(schema.representationProgress.representationId),
                  eq(schema.representationProgress.isFilelessManual, true),
                ),
        });
        if (!raced) {
          throw new ConflictError("Concurrent progress update failed");
        }
        const [updated] = await this.db
          .update(schema.representationProgress)
          .set({
            locatorJson: nextLocator as unknown as Record<string, unknown>,
            version: raced.version + 1,
            clientUpdatedAt: clampedClientTime,
            completedAt: isCompleted
              ? (raced.completedAt ?? now)
              : raced.completedAt,
            updatedAt: now,
          })
          .where(eq(schema.representationProgress.id, raced.id))
          .returning();
        saved = updated!;
      }
    }

    // Mirror into occurrence_positions (concurrent source positions per occurrence)
    if (occurrenceId) {
      const sourceKey = representationId ?? input.sourceApp ?? "default";
      await this.upsertOccurrencePosition(
        occurrenceId,
        work,
        input.sourceType,
        options?.connectionId ?? null,
        sourceKey,
        nextLocator,
        input.nativeProvenance ?? null,
        incomingQuality,
        representationId,
        clampedClientTime ?? now,
      );
    }

    // Update work_consumption_records (never overwrites completed with in_progress on backward browse)
    await this.syncWorkConsumptionRecord(
      userId,
      work,
      occurrenceId,
      isCompleted ? "completed" : "in_progress",
      options?.workSnapshot ?? null,
      now,
    );

    await this.logObservation(
      userId,
      input,
      nextLocator,
      clampedClientTime,
      options?.connectionId ?? null,
      options?.externalEventId ?? null,
      occurrenceId,
      "accepted",
    );

    return {
      outcome: "accepted",
      progress: saved,
      occurrenceId,
    };
  }

  /**
   * Explicitly start a new repeat occurrence (reread / rewatch / relisten).
   * Preserves all historical occurrences intact.
   */
  async startRepeatOccurrence(
    userId: string,
    work: WorkRef,
    options?: {
      representationId?: string | null;
      editionId?: string | null;
      editionLabel?: string | null;
      notes?: string | null;
      workSnapshot?: WorkSnapshot | null;
    },
  ) {
    const now = new Date();
    const existingCountRows = await this.db
      .select({ count: sql<number>`count(*)::integer` })
      .from(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, userId),
          eq(schema.consumptionOccurrences.workType, work.workType),
          eq(schema.consumptionOccurrences.workId, work.workId),
          isNull(schema.consumptionOccurrences.dismissedAt),
        ),
      );
    const nextNumber = (existingCountRows[0]?.count ?? 0) + 1;

    const [occ] = await this.db
      .insert(schema.consumptionOccurrences)
      .values({
        id: generateId(),
        userId,
        workType: work.workType,
        workId: work.workId,
        occurrenceNumber: nextNumber,
        isRepeat: nextNumber > 1,
        status: "in_progress",
        startedAt: now,
        representationId: options?.representationId ?? null,
        editionId: options?.editionId ?? null,
        editionLabel: options?.editionLabel ?? null,
        provenance: "manual",
        sourceType: "feylore",
        notes: options?.notes ?? null,
        workSnapshotJson:
          (options?.workSnapshot as unknown as Record<string, unknown>) ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await this.db
      .insert(schema.occurrenceWorkLinks)
      .values({
        occurrenceId: occ!.id,
        workType: work.workType,
        workId: work.workId,
        role: "primary",
        linkedAt: now,
      })
      .onConflictDoNothing();

    await this.upsertWorkRecord(
      userId,
      work,
      "in_progress",
      occ!.id,
      options?.workSnapshot ?? null,
      now,
    );

    return occ!;
  }

  /**
   * Dismiss an item from Continue Reading/Listening/Watching WITHOUT deleting
   * progress or historical occurrences.
   */
  async dismissFromContinue(userId: string, work: WorkRef) {
    const now = new Date();
    const existing = await this.db.query.workConsumptionRecords.findFirst({
      where: and(
        eq(schema.workConsumptionRecords.userId, userId),
        eq(schema.workConsumptionRecords.workType, work.workType),
        eq(schema.workConsumptionRecords.workId, work.workId),
      ),
    });
    if (!existing) throw new NotFoundError("Work consumption record not found");
    const [updated] = await this.db
      .update(schema.workConsumptionRecords)
      .set({ continueDismissedAt: now, updatedAt: now })
      .where(eq(schema.workConsumptionRecords.id, existing.id))
      .returning();
    return updated!;
  }

  private async resolveOrCreateOccurrence(
    userId: string,
    work: WorkRef,
    representationId: string | null,
    locator: CanonicalLocator,
    isCompletedInput: boolean,
    sourceType: string,
    connectionId: string | null,
    workSnapshot: WorkSnapshot | null,
    now: Date,
  ): Promise<string | null> {
    // 1. Check current work consumption record
    const record = await this.db.query.workConsumptionRecords.findFirst({
      where: and(
        eq(schema.workConsumptionRecords.userId, userId),
        eq(schema.workConsumptionRecords.workType, work.workType),
        eq(schema.workConsumptionRecords.workId, work.workId),
      ),
    });
    if (record?.currentOccurrenceId) {
      const occ = await this.db.query.consumptionOccurrences.findFirst({
        where: eq(schema.consumptionOccurrences.id, record.currentOccurrenceId),
      });
      if (occ) {
        const prog = deriveCanonicalTotalProgression(locator);
        if (
          occ.status === "in_progress" &&
          (isCompletedInput ||
            (prog != null && prog >= DEFAULT_COMPLETION_THRESHOLD))
        ) {
          await this.db
            .update(schema.consumptionOccurrences)
            .set({ status: "completed", completedAt: now, updatedAt: now })
            .where(eq(schema.consumptionOccurrences.id, occ.id));
        }
        return occ.id;
      }
    }

    // 2. Check direct 1-hop verified equivalent Work for an active in_progress occurrence!
    const equivalents = await resolveDirectEquivalentWorks(this.db, work);
    if (equivalents.length > 0) {
      const eqConditions = equivalents.map((e) =>
        and(
          eq(schema.occurrenceWorkLinks.workType, e.workType),
          eq(schema.occurrenceWorkLinks.workId, e.workId),
        ),
      );
      const linkedRows = await this.db
        .select({
          occurrence: schema.consumptionOccurrences,
        })
        .from(schema.occurrenceWorkLinks)
        .innerJoin(
          schema.consumptionOccurrences,
          eq(
            schema.consumptionOccurrences.id,
            schema.occurrenceWorkLinks.occurrenceId,
          ),
        )
        .where(
          and(
            eq(schema.consumptionOccurrences.userId, userId),
            eq(schema.consumptionOccurrences.status, "in_progress"),
            isNull(schema.consumptionOccurrences.dismissedAt),
            or(...eqConditions),
          ),
        )
        .orderBy(desc(schema.consumptionOccurrences.updatedAt))
        .limit(1);

      const sharedOcc = linkedRows[0]?.occurrence;
      if (sharedOcc) {
        await this.db
          .insert(schema.occurrenceWorkLinks)
          .values({
            occurrenceId: sharedOcc.id,
            workType: work.workType,
            workId: work.workId,
            role: "equivalent",
            linkedAt: now,
          })
          .onConflictDoNothing();

        const prog = deriveCanonicalTotalProgression(locator);
        if (
          isCompletedInput ||
          (prog != null && prog >= DEFAULT_COMPLETION_THRESHOLD)
        ) {
          await this.db
            .update(schema.consumptionOccurrences)
            .set({ status: "completed", completedAt: now, updatedAt: now })
            .where(eq(schema.consumptionOccurrences.id, sharedOcc.id));
        }
        return sharedOcc.id;
      }
    }

    // 3. Create first/new occurrence for this Work
    const prog = deriveCanonicalTotalProgression(locator);
    const shouldComplete =
      isCompletedInput ||
      (prog != null && prog >= DEFAULT_COMPLETION_THRESHOLD);
    const existingCountRows = await this.db
      .select({ count: sql<number>`count(*)::integer` })
      .from(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, userId),
          eq(schema.consumptionOccurrences.workType, work.workType),
          eq(schema.consumptionOccurrences.workId, work.workId),
          isNull(schema.consumptionOccurrences.dismissedAt),
        ),
      );
    const nextNumber = (existingCountRows[0]?.count ?? 0) + 1;
    const status: OccurrenceStatus = shouldComplete
      ? "completed"
      : "in_progress";

    const [created] = await this.db
      .insert(schema.consumptionOccurrences)
      .values({
        id: generateId(),
        userId,
        workType: work.workType,
        workId: work.workId,
        occurrenceNumber: nextNumber,
        isRepeat: nextNumber > 1,
        status,
        startedAt: now,
        completedAt: shouldComplete ? now : null,
        representationId,
        provenance: "observed",
        sourceType,
        connectionId,
        workSnapshotJson:
          (workSnapshot as unknown as Record<string, unknown>) ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await this.db
      .insert(schema.occurrenceWorkLinks)
      .values({
        occurrenceId: created!.id,
        workType: work.workType,
        workId: work.workId,
        role: "primary",
        linkedAt: now,
      })
      .onConflictDoNothing();

    return created!.id;
  }

  private async upsertOccurrencePosition(
    occurrenceId: string,
    work: WorkRef,
    sourceType: string,
    connectionId: string | null,
    sourceKey: string,
    locator: CanonicalLocator,
    provenance: NativeLocatorProvenance | null,
    mappingQuality: MappingQuality,
    representationId: string | null,
    observedAt: Date,
  ) {
    const existing = await this.db.query.occurrencePositions.findFirst({
      where: and(
        eq(schema.occurrencePositions.occurrenceId, occurrenceId),
        eq(schema.occurrencePositions.sourceType, sourceType),
        eq(schema.occurrencePositions.sourceKey, sourceKey),
        connectionId
          ? eq(schema.occurrencePositions.connectionId, connectionId)
          : isNull(schema.occurrencePositions.connectionId),
      ),
    });
    if (existing) {
      await this.db
        .update(schema.occurrencePositions)
        .set({
          locatorJson: locator as unknown as Record<string, unknown>,
          nativeProvenanceJson: provenance as unknown as Record<
            string,
            unknown
          > | null,
          mappingQuality,
          representationId,
          observedAt,
        })
        .where(eq(schema.occurrencePositions.id, existing.id));
    } else {
      await this.db.insert(schema.occurrencePositions).values({
        id: generateId(),
        occurrenceId,
        workType: work.workType,
        workId: work.workId,
        sourceType,
        connectionId,
        sourceKey,
        locatorJson: locator as unknown as Record<string, unknown>,
        nativeProvenanceJson: provenance as unknown as Record<
          string,
          unknown
        > | null,
        mappingQuality,
        representationId,
        observedAt,
        createdAt: observedAt,
      });
    }
  }

  private async syncWorkConsumptionRecord(
    userId: string,
    work: WorkRef,
    occurrenceId: string | null,
    incomingStatus: WorkConsumptionStatus,
    workSnapshot: WorkSnapshot | null,
    now: Date,
  ) {
    const existing = await this.db.query.workConsumptionRecords.findFirst({
      where: and(
        eq(schema.workConsumptionRecords.userId, userId),
        eq(schema.workConsumptionRecords.workType, work.workType),
        eq(schema.workConsumptionRecords.workId, work.workId),
      ),
    });
    if (!existing) {
      await this.upsertWorkRecord(
        userId,
        work,
        incomingStatus,
        occurrenceId,
        workSnapshot,
        now,
      );
      return;
    }
    // Preserve completed status on non-destructive backward browse
    const nextStatus: WorkConsumptionStatus =
      existing.status === "completed" && incomingStatus === "in_progress"
        ? "completed"
        : incomingStatus;

    await this.db
      .update(schema.workConsumptionRecords)
      .set({
        status: nextStatus,
        currentOccurrenceId: occurrenceId ?? existing.currentOccurrenceId,
        lastActivityAt: now,
        workSnapshotJson:
          (workSnapshot as unknown as Record<string, unknown>) ??
          existing.workSnapshotJson,
        updatedAt: now,
      })
      .where(eq(schema.workConsumptionRecords.id, existing.id));
  }

  private async upsertWorkRecord(
    userId: string,
    work: WorkRef,
    status: WorkConsumptionStatus,
    occurrenceId: string | null,
    workSnapshot: WorkSnapshot | null,
    now: Date,
  ) {
    await this.db
      .insert(schema.workConsumptionRecords)
      .values({
        id: generateId(),
        userId,
        workType: work.workType,
        workId: work.workId,
        status,
        currentOccurrenceId: occurrenceId,
        lastActivityAt: now,
        workSnapshotJson:
          (workSnapshot as unknown as Record<string, unknown>) ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.workConsumptionRecords.userId,
          schema.workConsumptionRecords.workType,
          schema.workConsumptionRecords.workId,
        ],
        set: {
          status,
          currentOccurrenceId: occurrenceId,
          lastActivityAt: now,
          updatedAt: now,
        },
      });
  }

  private async logObservation(
    userId: string,
    input: ProgressUpdateInput,
    locator: CanonicalLocator,
    clientObservedAt: Date | null,
    connectionId: string | null,
    externalEventId: string | null,
    occurrenceId: string | null,
    outcome: "accepted" | "idempotent" | "stale" | "conflicted" | "rejected",
  ) {
    await this.db
      .insert(schema.progressObservations)
      .values({
        id: generateId(),
        userId,
        workType: input.workType,
        workId: input.workId,
        representationId: input.representationId ?? null,
        occurrenceId,
        sourceType: input.sourceType,
        sourceApp: input.sourceApp ?? null,
        connectionId,
        deviceId: input.deviceId ?? null,
        clientId: input.clientId ?? null,
        externalEventId,
        idempotencyKey: input.idempotencyKey ?? null,
        locatorJson: locator as unknown as Record<string, unknown>,
        nativeProvenanceJson: (input.nativeProvenance ??
          null) as unknown as Record<string, unknown> | null,
        mappingQuality: input.mappingQuality ?? "exact",
        clientObservedAt,
        receivedAt: new Date(),
        outcome,
      })
      .onConflictDoNothing();
  }
}
