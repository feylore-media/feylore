import { and, count, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import {
  normalizeUriFragment,
  readingPositionFromLocator,
  readingPositionInputSchema,
  type ReadingPositionAnchor,
  type ReadingPositionInput,
  type ReadingPositionPublic,
} from "../../../shared/reading-position.js";
import {
  readingOccurrenceCreateSchema,
  readingStatusSchema,
  type ReadingOccurrenceCreate,
  type ReadingOccurrencePublic,
  type ReadingStatus,
  type WorkReadingHistoryPublic,
} from "../../../shared/reading-history.js";
import type { ReadingLocator } from "../../../shared/reading-progress.js";
import type { StatsFactRecorder } from "../stats/facts.js";

type ReadingDb = Pick<
  Database,
  "select" | "insert" | "update" | "delete" | "query"
>;

type WorkRef = { workType: string; workId: string };

function publicPosition(
  row: typeof schema.occurrencePositions.$inferSelect,
): ReadingPositionPublic {
  const raw = row.locatorJson as Record<string, unknown>;
  const position: ReadingPositionAnchor =
    typeof raw.kind === "string" &&
    ["page", "percentage", "chapter", "temporal", "resource"].includes(raw.kind)
      ? (raw as unknown as ReadingPositionAnchor)
      : (readingPositionFromLocator(raw as unknown as ReadingLocator) ?? {
          kind: "percentage",
          value:
            typeof raw.totalProgression === "number"
              ? Math.round(raw.totalProgression * 100)
              : 0,
        });
  return {
    id: row.id,
    sourceType: row.sourceType,
    sourceKey: row.sourceKey,
    position,
    mappingQuality:
      row.mappingQuality as ReadingPositionPublic["mappingQuality"],
    manifestationId: row.manifestationId,
    representationId: row.representationId,
    observedAt: row.observedAt.toISOString(),
  };
}

function toCanonicalMappingQuality(
  quality: ReadingPositionInput["mappingQuality"] | string,
): "exact" | "verified" | "user_confirmed" | "approximate" | "unavailable" {
  switch (quality) {
    case "exact":
    case "verified":
    case "user_confirmed":
    case "approximate":
    case "unavailable":
      return quality;
    case "independent":
      return "exact";
    case "unmapped":
    default:
      return "unavailable";
  }
}

function toCanonicalOccurrenceStatus(
  status: ReadingOccurrencePublic["status"],
): "in_progress" | "paused" | "completed" | "abandoned" {
  return status === "reading" ? "in_progress" : status;
}

function fromCanonicalOccurrenceStatus(
  status: string,
): ReadingOccurrencePublic["status"] {
  if (status === "in_progress") return "reading";
  if (status === "paused" || status === "completed" || status === "abandoned")
    return status;
  return "reading";
}

function toCanonicalWorkStatus(
  status: ReadingStatus,
): "planned" | "in_progress" | "paused" | "completed" | "abandoned" {
  switch (status) {
    case "to_read":
      return "planned";
    case "reading":
      return "in_progress";
    case "paused":
      return "paused";
    case "finished":
      return "completed";
    case "abandoned":
      return "abandoned";
  }
}

function fromCanonicalWorkStatus(status: string): ReadingStatus {
  switch (status) {
    case "planned":
      return "to_read";
    case "in_progress":
      return "reading";
    case "paused":
      return "paused";
    case "completed":
      return "finished";
    case "abandoned":
      return "abandoned";
    default:
      return "to_read";
  }
}

function statusForOccurrence(
  status: ReadingOccurrencePublic["status"],
): ReadingStatus {
  switch (status) {
    case "reading":
      return "reading";
    case "paused":
      return "paused";
    case "completed":
      return "finished";
    case "abandoned":
      return "abandoned";
  }
}

function normalizeAnchor(
  position: ReadingPositionAnchor,
): ReadingPositionAnchor {
  if (position.kind !== "resource" || !position.fragment) return position;
  return {
    ...position,
    fragment: normalizeUriFragment(position.fragment),
  };
}

export class ReadingHistoryService {
  constructor(
    private readonly db: Database,
    private readonly statsRecorder?: StatsFactRecorder,
  ) {}

  private async validateWorkReference(
    db: ReadingDb,
    work: WorkRef,
    manifestationId?: string | null,
    representationId?: string | null,
  ) {
    if (manifestationId) {
      const manifestation = await db
        .select({ id: schema.creativeWorkManifestations.id })
        .from(schema.creativeWorkManifestations)
        .innerJoin(
          schema.creativeWorkExpressions,
          eq(
            schema.creativeWorkExpressions.id,
            schema.creativeWorkManifestations.expressionId,
          ),
        )
        .where(
          and(
            eq(schema.creativeWorkManifestations.id, manifestationId),
            eq(schema.creativeWorkExpressions.workType, work.workType),
            eq(schema.creativeWorkExpressions.workId, work.workId),
          ),
        )
        .limit(1);
      if (!manifestation.length)
        throw new ValidationError("Manifestation does not belong to this work");
    }

    if (representationId) {
      const representation = await db
        .select({
          id: schema.representations.id,
          manifestationId: schema.representations.manifestationId,
        })
        .from(schema.representations)
        .innerJoin(
          schema.creativeWorkManifestations,
          eq(
            schema.creativeWorkManifestations.id,
            schema.representations.manifestationId,
          ),
        )
        .innerJoin(
          schema.creativeWorkExpressions,
          eq(
            schema.creativeWorkExpressions.id,
            schema.creativeWorkManifestations.expressionId,
          ),
        )
        .where(
          and(
            eq(schema.representations.id, representationId),
            eq(schema.creativeWorkExpressions.workType, work.workType),
            eq(schema.creativeWorkExpressions.workId, work.workId),
          ),
        )
        .limit(1);
      if (!representation.length)
        throw new ValidationError(
          "Representation does not belong to this work",
        );
      if (
        manifestationId &&
        representation[0]!.manifestationId &&
        representation[0]!.manifestationId !== manifestationId
      )
        throw new ValidationError(
          "Representation does not belong to this manifestation",
        );
    }
  }

  private async createOccurrenceInTransaction(
    db: ReadingDb,
    userId: string,
    work: WorkRef,
    input: ReadingOccurrenceCreate,
    source: { type: string; recordId?: string | null } = {
      type: "feylore",
    },
  ) {
    const startedAt =
      input.startedAt == null ? null : new Date(input.startedAt);
    const completedAt =
      input.completedAt == null ? null : new Date(input.completedAt);
    if (startedAt && completedAt && startedAt.getTime() > completedAt.getTime())
      throw new ValidationError("Start date must not be after completion date");
    await this.validateWorkReference(
      db,
      work,
      input.manifestationId,
      input.representationId,
    );

    if (source.recordId) {
      const [existing] = await db
        .select()
        .from(schema.consumptionOccurrences)
        .where(
          and(
            eq(schema.consumptionOccurrences.userId, userId),
            eq(schema.consumptionOccurrences.sourceType, source.type),
            eq(schema.consumptionOccurrences.sourceRecordId, source.recordId),
            isNull(schema.consumptionOccurrences.dismissedAt),
          ),
        )
        .limit(1);
      if (existing) {
        if (
          existing.workType !== work.workType ||
          existing.workId !== work.workId
        )
          throw new ValidationError(
            "Source record is already associated with another work",
          );
        return existing;
      }
    }

    const [maxRow] = await db
      .select({
        maxNum: sql<number>`coalesce(max(${schema.consumptionOccurrences.occurrenceNumber}), 0)::int`,
      })
      .from(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, userId),
          eq(schema.consumptionOccurrences.workType, work.workType),
          eq(schema.consumptionOccurrences.workId, work.workId),
        ),
      );
    const occurrenceNumber = (maxRow?.maxNum ?? 0) + 1;
    const canonicalStatus = toCanonicalOccurrenceStatus(input.status);
    const occurrenceId = generateId();
    const [occurrence] = await db
      .insert(schema.consumptionOccurrences)
      .values({
        id: occurrenceId,
        userId,
        workType: work.workType,
        workId: work.workId,
        occurrenceNumber,
        isRepeat: occurrenceNumber > 1,
        status: canonicalStatus,
        startedAt,
        completedAt,
        manifestationId: input.manifestationId ?? null,
        representationId: input.representationId ?? null,
        provenance: source.type === "feylore" ? "observed" : "imported",
        sourceType: source.type,
        sourceRecordId: source.recordId ?? null,
      })
      .returning();
    if (!occurrence) throw new Error("Reading occurrence could not be created");
    await db
      .insert(schema.occurrenceWorkLinks)
      .values({
        occurrenceId,
        workType: work.workType,
        workId: work.workId,
        role: "primary",
      })
      .onConflictDoNothing();
    const recordStatus = toCanonicalWorkStatus(
      statusForOccurrence(input.status),
    );
    await db
      .insert(schema.workConsumptionRecords)
      .values({
        id: generateId(),
        userId,
        workType: work.workType,
        workId: work.workId,
        status: recordStatus,
        currentOccurrenceId: occurrenceId,
        lastActivityAt: completedAt ?? startedAt ?? new Date(),
      })
      .onConflictDoUpdate({
        target: [
          schema.workConsumptionRecords.userId,
          schema.workConsumptionRecords.workType,
          schema.workConsumptionRecords.workId,
        ],
        set: {
          status: recordStatus,
          currentOccurrenceId: occurrenceId,
          lastActivityAt: completedAt ?? startedAt ?? new Date(),
          updatedAt: new Date(),
        },
      });
    return occurrence;
  }

  private async savePositionInTransaction(
    db: ReadingDb,
    occurrenceId: string,
    work: WorkRef,
    input: ReadingPositionInput,
    now = new Date(),
  ) {
    const position = normalizeAnchor(input.position);
    const locatorJson = position as unknown as Record<string, unknown>;
    const observedAt = input.observedAt ? new Date(input.observedAt) : now;
    const [existing] = await db
      .select()
      .from(schema.occurrencePositions)
      .where(
        and(
          eq(schema.occurrencePositions.occurrenceId, occurrenceId),
          eq(schema.occurrencePositions.sourceType, input.sourceType),
          eq(schema.occurrencePositions.sourceKey, input.sourceKey),
        ),
      )
      .limit(1);
    if (existing && existing.observedAt > observedAt) return existing;
    if (existing) {
      const [updated] = await db
        .update(schema.occurrencePositions)
        .set({
          locatorJson,
          mappingQuality: toCanonicalMappingQuality(input.mappingQuality),
          manifestationId: input.manifestationId ?? null,
          representationId: input.representationId ?? null,
          observedAt,
        })
        .where(
          and(
            eq(schema.occurrencePositions.id, existing.id),
            lte(schema.occurrencePositions.observedAt, observedAt),
          ),
        )
        .returning();
      if (updated) return updated;
      const [latest] = await db
        .select()
        .from(schema.occurrencePositions)
        .where(eq(schema.occurrencePositions.id, existing.id))
        .limit(1);
      if (!latest) throw new Error("Reading position could not be saved");
      return latest;
    }
    const [created] = await db
      .insert(schema.occurrencePositions)
      .values({
        id: generateId(),
        occurrenceId,
        workType: work.workType,
        workId: work.workId,
        sourceType: input.sourceType,
        sourceKey: input.sourceKey,
        locatorJson,
        mappingQuality: toCanonicalMappingQuality(input.mappingQuality),
        manifestationId: input.manifestationId ?? null,
        representationId: input.representationId ?? null,
        observedAt,
      })
      .returning();
    if (!created) throw new Error("Reading position could not be saved");
    return created;
  }

  async getHistory(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<WorkReadingHistoryPublic> {
    const [recordRow] = await this.db
      .select()
      .from(schema.workConsumptionRecords)
      .where(
        and(
          eq(schema.workConsumptionRecords.userId, userId),
          eq(schema.workConsumptionRecords.workType, workType),
          eq(schema.workConsumptionRecords.workId, workId),
        ),
      )
      .limit(1);
    const occurrenceRows = await this.db
      .select({
        id: schema.consumptionOccurrences.id,
        status: schema.consumptionOccurrences.status,
        startedAt: schema.consumptionOccurrences.startedAt,
        completedAt: schema.consumptionOccurrences.completedAt,
        manifestationId: schema.consumptionOccurrences.manifestationId,
        representationId: schema.consumptionOccurrences.representationId,
        sourceType: schema.consumptionOccurrences.sourceType,
        createdAt: schema.consumptionOccurrences.createdAt,
      })
      .from(schema.consumptionOccurrences)
      .innerJoin(
        schema.occurrenceWorkLinks,
        eq(
          schema.occurrenceWorkLinks.occurrenceId,
          schema.consumptionOccurrences.id,
        ),
      )
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, userId),
          eq(schema.occurrenceWorkLinks.workType, workType),
          eq(schema.occurrenceWorkLinks.workId, workId),
          isNull(schema.consumptionOccurrences.dismissedAt),
        ),
      )
      .orderBy(desc(schema.consumptionOccurrences.createdAt))
      .limit(200);
    if (!recordRow && occurrenceRows.length === 0)
      return { record: null, occurrences: [] };

    const occurrenceIds = occurrenceRows.map((row) => row.id);
    const [positionRows, completedCounts] = await Promise.all([
      occurrenceIds.length
        ? this.db
            .select()
            .from(schema.occurrencePositions)
            .where(
              inArray(schema.occurrencePositions.occurrenceId, occurrenceIds),
            )
            .orderBy(desc(schema.occurrencePositions.observedAt))
            .limit(2000)
        : Promise.resolve([]),
      this.db
        .select({ value: count() })
        .from(schema.consumptionOccurrences)
        .innerJoin(
          schema.occurrenceWorkLinks,
          eq(
            schema.occurrenceWorkLinks.occurrenceId,
            schema.consumptionOccurrences.id,
          ),
        )
        .where(
          and(
            eq(schema.consumptionOccurrences.userId, userId),
            eq(schema.occurrenceWorkLinks.workType, workType),
            eq(schema.occurrenceWorkLinks.workId, workId),
            eq(schema.consumptionOccurrences.status, "completed"),
            isNull(schema.consumptionOccurrences.dismissedAt),
          ),
        ),
    ]);
    const positionsByOccurrence = new Map<string, ReadingPositionPublic[]>();
    for (const row of positionRows) {
      const positions = positionsByOccurrence.get(row.occurrenceId) ?? [];
      positions.push(publicPosition(row));
      positionsByOccurrence.set(row.occurrenceId, positions);
    }
    const occurrences: ReadingOccurrencePublic[] = occurrenceRows.map(
      (row) => ({
        id: row.id,
        status: fromCanonicalOccurrenceStatus(row.status),
        startedAt: row.startedAt?.toISOString() ?? null,
        completedAt: row.completedAt?.toISOString() ?? null,
        manifestationId: row.manifestationId,
        representationId: row.representationId,
        sourceType: row.sourceType,
        positions: positionsByOccurrence.get(row.id) ?? [],
        createdAt: row.createdAt.toISOString(),
      }),
    );
    const currentOccurrence =
      occurrences.find(
        (occurrence) => occurrence.id === recordRow?.currentOccurrenceId,
      ) ?? null;

    return {
      record: recordRow
        ? {
            id: recordRow.id,
            status: fromCanonicalWorkStatus(recordRow.status),
            currentOccurrenceId: recordRow.currentOccurrenceId,
            completedReadCount: completedCounts[0]?.value ?? 0,
            currentOccurrence,
            updatedAt: recordRow.updatedAt.toISOString(),
          }
        : null,
      occurrences,
    };
  }

  async createOccurrence(
    userId: string,
    work: WorkRef,
    input: ReadingOccurrenceCreate,
    source?: { type: string; recordId?: string | null },
  ): Promise<WorkReadingHistoryPublic> {
    const parsed = readingOccurrenceCreateSchema.parse(input);
    const occurrence = await this.db.transaction(async (tx) => {
      return await this.createOccurrenceInTransaction(
        tx,
        userId,
        work,
        parsed,
        source,
      );
    });
    if (parsed.status === "completed") {
      await this.recordComicCompletion(
        userId,
        work,
        occurrence.id,
        occurrence.completedAt ?? new Date(),
      );
    }
    return this.getHistory(userId, work.workType, work.workId);
  }

  async createSourceOccurrences(
    userId: string,
    work: WorkRef,
    sourceType: string,
    occurrences: Array<{ recordId: string; input: ReadingOccurrenceCreate }>,
    preserveCurrent = true,
  ): Promise<WorkReadingHistoryPublic> {
    if (!sourceType.trim() || occurrences.length === 0)
      throw new ValidationError("Imported reading history is empty");
    const parsed = occurrences.map((occurrence) => ({
      recordId: occurrence.recordId.trim(),
      input: readingOccurrenceCreateSchema.parse(occurrence.input),
    }));
    if (parsed.some((occurrence) => !occurrence.recordId))
      throw new ValidationError("Imported reading occurrence needs an ID");

    const completedOccurrences: Array<{ id: string; completedAt: Date }> = [];
    await this.db.transaction(async (tx) => {
      const [previousRecord] = await tx
        .select()
        .from(schema.workConsumptionRecords)
        .where(
          and(
            eq(schema.workConsumptionRecords.userId, userId),
            eq(schema.workConsumptionRecords.workType, work.workType),
            eq(schema.workConsumptionRecords.workId, work.workId),
          ),
        )
        .limit(1);
      let latest = null as Awaited<
        ReturnType<ReadingHistoryService["createOccurrenceInTransaction"]>
      > | null;
      for (const occurrence of parsed) {
        latest = await this.createOccurrenceInTransaction(
          tx,
          userId,
          work,
          occurrence.input,
          { type: sourceType, recordId: occurrence.recordId },
        );
        if (latest.status === "completed" && latest.completedAt) {
          completedOccurrences.push({
            id: latest.id,
            completedAt: latest.completedAt,
          });
        }
      }

      if (latest && (!preserveCurrent || !previousRecord)) {
        const canonicalStatus = toCanonicalWorkStatus(
          statusForOccurrence(fromCanonicalOccurrenceStatus(latest.status)),
        );
        await tx
          .insert(schema.workConsumptionRecords)
          .values({
            id: generateId(),
            userId,
            workType: work.workType,
            workId: work.workId,
            status: canonicalStatus,
            currentOccurrenceId: latest.id,
          })
          .onConflictDoUpdate({
            target: [
              schema.workConsumptionRecords.userId,
              schema.workConsumptionRecords.workType,
              schema.workConsumptionRecords.workId,
            ],
            set: {
              status: canonicalStatus,
              currentOccurrenceId: latest.id,
              updatedAt: new Date(),
            },
          });
      } else if (previousRecord && preserveCurrent) {
        await tx
          .update(schema.workConsumptionRecords)
          .set({
            status: previousRecord.status,
            currentOccurrenceId: previousRecord.currentOccurrenceId,
            updatedAt: previousRecord.updatedAt,
          })
          .where(eq(schema.workConsumptionRecords.id, previousRecord.id));
      }
    });
    for (const occurrence of completedOccurrences) {
      await this.recordComicCompletion(
        userId,
        work,
        occurrence.id,
        occurrence.completedAt,
      );
    }
    return this.getHistory(userId, work.workType, work.workId);
  }

  async setStatus(
    userId: string,
    work: WorkRef,
    rawStatus: ReadingStatus,
  ): Promise<WorkReadingHistoryPublic> {
    const status = readingStatusSchema.parse(rawStatus);
    const completedOccurrences: Array<{ id: string; completedAt: Date }> = [];
    await this.db.transaction(async (tx) => {
      const [record] = await tx
        .select()
        .from(schema.workConsumptionRecords)
        .where(
          and(
            eq(schema.workConsumptionRecords.userId, userId),
            eq(schema.workConsumptionRecords.workType, work.workType),
            eq(schema.workConsumptionRecords.workId, work.workId),
          ),
        )
        .limit(1);
      const [current] = record?.currentOccurrenceId
        ? await tx
            .select()
            .from(schema.consumptionOccurrences)
            .where(
              and(
                eq(
                  schema.consumptionOccurrences.id,
                  record.currentOccurrenceId,
                ),
                eq(schema.consumptionOccurrences.userId, userId),
              ),
            )
            .limit(1)
        : [];
      const now = new Date();
      let currentOccurrenceId = record?.currentOccurrenceId ?? null;
      const nextStatus = toCanonicalWorkStatus(status);

      if (status === "reading") {
        if (
          !current ||
          current.status === "completed" ||
          current.status === "abandoned"
        ) {
          const created = await this.createOccurrenceInTransaction(
            tx,
            userId,
            work,
            { status: "reading", startedAt: now.toISOString() },
          );
          currentOccurrenceId = created.id;
        } else {
          await tx
            .update(schema.consumptionOccurrences)
            .set({ status: "in_progress", updatedAt: now })
            .where(eq(schema.consumptionOccurrences.id, current.id));
        }
      } else if (status === "paused") {
        if (current && current.status === "in_progress") {
          await tx
            .update(schema.consumptionOccurrences)
            .set({ status: "paused", updatedAt: now })
            .where(eq(schema.consumptionOccurrences.id, current.id));
        }
      } else if (status === "finished") {
        if (!current || current.status === "abandoned") {
          const created = await this.createOccurrenceInTransaction(
            tx,
            userId,
            work,
            { status: "completed", completedAt: now.toISOString() },
          );
          currentOccurrenceId = created.id;
        } else if (current.status !== "completed") {
          await tx
            .update(schema.consumptionOccurrences)
            .set({ status: "completed", completedAt: now, updatedAt: now })
            .where(eq(schema.consumptionOccurrences.id, current.id));
        }
      } else if (status === "abandoned") {
        if (current && current.status !== "completed") {
          await tx
            .update(schema.consumptionOccurrences)
            .set({ status: "abandoned", updatedAt: now })
            .where(eq(schema.consumptionOccurrences.id, current.id));
        } else {
          currentOccurrenceId = null;
        }
      } else {
        if (
          current &&
          (current.status === "in_progress" || current.status === "paused")
        ) {
          await tx
            .update(schema.consumptionOccurrences)
            .set({ status: "abandoned", updatedAt: now })
            .where(eq(schema.consumptionOccurrences.id, current.id));
        }
        currentOccurrenceId = null;
      }

      const [updatedRecord] = await tx
        .insert(schema.workConsumptionRecords)
        .values({
          id: generateId(),
          userId,
          workType: work.workType,
          workId: work.workId,
          status: nextStatus,
          currentOccurrenceId,
          lastActivityAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.workConsumptionRecords.userId,
            schema.workConsumptionRecords.workType,
            schema.workConsumptionRecords.workId,
          ],
          set: {
            status: nextStatus,
            currentOccurrenceId,
            lastActivityAt: now,
            updatedAt: now,
          },
        })
        .returning();
      if (!updatedRecord) throw new Error("Reading status could not be saved");
      if (status === "finished" && currentOccurrenceId) {
        const [occurrence] = await tx
          .select()
          .from(schema.consumptionOccurrences)
          .where(
            and(
              eq(schema.consumptionOccurrences.id, currentOccurrenceId),
              eq(schema.consumptionOccurrences.userId, userId),
            ),
          )
          .limit(1);
        if (occurrence?.completedAt)
          completedOccurrences.push({
            id: occurrence.id,
            completedAt: occurrence.completedAt,
          });
      }
    });
    const completedOccurrence = completedOccurrences[0];
    if (completedOccurrence) {
      await this.recordComicCompletion(
        userId,
        work,
        completedOccurrence.id,
        completedOccurrence.completedAt,
      );
    }
    return this.getHistory(userId, work.workType, work.workId);
  }

  private async recordComicCompletion(
    userId: string,
    work: WorkRef,
    occurrenceId: string,
    completedAt: Date,
  ) {
    if (work.workType !== "comic") return;
    await this.statsRecorder?.record({
      userId,
      kind: "completed",
      subjectType: work.workType,
      subjectId: work.workId,
      occurredAt: completedAt,
      value: 1,
      unit: "count",
      source: "consumption_occurrences",
      sourceKey: occurrenceId,
    });
  }

  async recordManualPosition(
    userId: string,
    work: WorkRef,
    input: {
      position: ReadingPositionAnchor;
      sourceKey?: string;
      manifestationId?: string | null;
      representationId?: string | null;
      mappingQuality: ReadingPositionInput["mappingQuality"];
    },
  ): Promise<WorkReadingHistoryPublic> {
    const position = normalizeAnchor(input.position);
    await this.validateWorkReference(
      this.db,
      work,
      input.manifestationId,
      input.representationId,
    );
    await this.db.transaction(async (tx) => {
      const [record] = await tx
        .select()
        .from(schema.workConsumptionRecords)
        .where(
          and(
            eq(schema.workConsumptionRecords.userId, userId),
            eq(schema.workConsumptionRecords.workType, work.workType),
            eq(schema.workConsumptionRecords.workId, work.workId),
          ),
        )
        .limit(1);
      const [current] = record?.currentOccurrenceId
        ? await tx
            .select()
            .from(schema.consumptionOccurrences)
            .where(
              and(
                eq(
                  schema.consumptionOccurrences.id,
                  record.currentOccurrenceId,
                ),
                eq(schema.consumptionOccurrences.userId, userId),
              ),
            )
            .limit(1)
        : [];
      const now = new Date();
      let occurrence = current;
      if (
        !occurrence ||
        occurrence.status === "completed" ||
        occurrence.status === "abandoned"
      ) {
        occurrence = await this.createOccurrenceInTransaction(
          tx,
          userId,
          work,
          {
            status: "reading",
            startedAt: now.toISOString(),
            manifestationId: input.manifestationId,
            representationId: input.representationId,
          },
          { type: "manual-position" },
        );
      } else if (occurrence.status === "paused") {
        await tx
          .update(schema.consumptionOccurrences)
          .set({ status: "in_progress", updatedAt: now })
          .where(eq(schema.consumptionOccurrences.id, occurrence.id));
      }

      const sourceKey =
        input.sourceKey?.trim() ||
        `${input.manifestationId ?? "work"}:${input.representationId ?? "physical"}`;
      await this.savePositionInTransaction(tx, occurrence.id, work, {
        sourceType: "manual",
        sourceKey,
        position,
        mappingQuality: input.mappingQuality,
        manifestationId: input.manifestationId,
        representationId: input.representationId,
      });
      await tx
        .insert(schema.workConsumptionRecords)
        .values({
          id: generateId(),
          userId,
          workType: work.workType,
          workId: work.workId,
          status: "in_progress",
          currentOccurrenceId: occurrence.id,
          lastActivityAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.workConsumptionRecords.userId,
            schema.workConsumptionRecords.workType,
            schema.workConsumptionRecords.workId,
          ],
          set: {
            status: "in_progress",
            currentOccurrenceId: occurrence.id,
            lastActivityAt: now,
            updatedAt: now,
          },
        });
    });
    return this.getHistory(userId, work.workType, work.workId);
  }

  async recordSourcePosition(
    userId: string,
    work: WorkRef,
    rawInput: ReadingPositionInput,
  ): Promise<WorkReadingHistoryPublic> {
    const input = readingPositionInputSchema.parse(rawInput);
    const position = normalizeAnchor(input.position);
    await this.validateWorkReference(
      this.db,
      work,
      input.manifestationId,
      input.representationId,
    );
    await this.db.transaction(async (tx) => {
      const [record] = await tx
        .select()
        .from(schema.workConsumptionRecords)
        .where(
          and(
            eq(schema.workConsumptionRecords.userId, userId),
            eq(schema.workConsumptionRecords.workType, work.workType),
            eq(schema.workConsumptionRecords.workId, work.workId),
          ),
        )
        .limit(1);
      const [current] = record?.currentOccurrenceId
        ? await tx
            .select()
            .from(schema.consumptionOccurrences)
            .where(
              and(
                eq(
                  schema.consumptionOccurrences.id,
                  record.currentOccurrenceId,
                ),
                eq(schema.consumptionOccurrences.userId, userId),
              ),
            )
            .limit(1)
        : [];
      const now = new Date();
      let occurrence = current;
      if (
        !occurrence ||
        occurrence.status === "completed" ||
        occurrence.status === "abandoned"
      ) {
        occurrence = await this.createOccurrenceInTransaction(
          tx,
          userId,
          work,
          {
            status: "reading",
            manifestationId: input.manifestationId,
            representationId: input.representationId,
          },
          { type: input.sourceType },
        );
      } else if (occurrence.status === "paused") {
        await tx
          .update(schema.consumptionOccurrences)
          .set({ status: "in_progress", updatedAt: now })
          .where(eq(schema.consumptionOccurrences.id, occurrence.id));
      }

      await this.savePositionInTransaction(tx, occurrence.id, work, {
        ...input,
        position,
      });
      await tx
        .insert(schema.workConsumptionRecords)
        .values({
          id: generateId(),
          userId,
          workType: work.workType,
          workId: work.workId,
          status: "in_progress",
          currentOccurrenceId: occurrence.id,
          lastActivityAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.workConsumptionRecords.userId,
            schema.workConsumptionRecords.workType,
            schema.workConsumptionRecords.workId,
          ],
          set: {
            status: "in_progress",
            currentOccurrenceId: occurrence.id,
            lastActivityAt: now,
            updatedAt: now,
          },
        });
    });
    return this.getHistory(userId, work.workType, work.workId);
  }

  async recordRepresentationProgress(
    userId: string,
    work: WorkRef,
    representationId: string,
    locator: ReadingLocator,
    options: {
      completed: boolean;
      reopened: boolean;
      deviceId?: string | null;
      clientId?: string | null;
      observedAt?: Date | null;
      replay?: boolean;
    },
  ) {
    const representation = await this.db.query.representations.findFirst({
      where: eq(schema.representations.id, representationId),
    });
    if (!representation) throw new NotFoundError("Representation not found");
    await this.validateWorkReference(
      this.db,
      work,
      representation.manifestationId,
      representationId,
    );
    const now = options.observedAt ?? new Date();
    let completedOccurrenceId: string | null = null;
    await this.db.transaction(async (tx) => {
      const [record] = await tx
        .select()
        .from(schema.workConsumptionRecords)
        .where(
          and(
            eq(schema.workConsumptionRecords.userId, userId),
            eq(schema.workConsumptionRecords.workType, work.workType),
            eq(schema.workConsumptionRecords.workId, work.workId),
          ),
        )
        .limit(1);
      const [current] = record?.currentOccurrenceId
        ? await tx
            .select()
            .from(schema.consumptionOccurrences)
            .where(
              and(
                eq(
                  schema.consumptionOccurrences.id,
                  record.currentOccurrenceId,
                ),
                eq(schema.consumptionOccurrences.userId, userId),
              ),
            )
            .limit(1)
        : [];
      let occurrence = current;
      if (
        !occurrence ||
        (!options.replay &&
          (options.reopened ||
            (occurrence.status === "abandoned" && !options.completed) ||
            (occurrence.status === "completed" && !options.completed)))
      ) {
        occurrence = await this.createOccurrenceInTransaction(
          tx,
          userId,
          work,
          {
            status: options.completed ? "completed" : "reading",
            startedAt: options.completed ? null : now.toISOString(),
            completedAt: options.completed ? now.toISOString() : null,
            manifestationId: representation.manifestationId,
            representationId,
          },
          { type: "feylore-reader" },
        );
      } else if (
        !options.replay &&
        options.completed &&
        occurrence.status !== "completed"
      ) {
        await tx
          .update(schema.consumptionOccurrences)
          .set({
            status: "completed",
            completedAt: now,
            updatedAt: now,
            manifestationId:
              representation.manifestationId ?? occurrence.manifestationId,
            representationId,
          })
          .where(eq(schema.consumptionOccurrences.id, occurrence.id));
      } else if (
        !options.replay &&
        !options.completed &&
        occurrence.status === "paused"
      ) {
        await tx
          .update(schema.consumptionOccurrences)
          .set({ status: "in_progress", updatedAt: now })
          .where(eq(schema.consumptionOccurrences.id, occurrence.id));
      }

      const anchor = readingPositionFromLocator(locator) ?? {
        kind: "resource" as const,
        resourceId:
          representation.format === "epub"
            ? "epub-publication"
            : "representation-resource",
      };
      const sourceKey = [
        representationId,
        options.deviceId ?? options.clientId ?? "default",
      ].join(":");
      const sourceType =
        representation.format === "epub"
          ? "native-epub"
          : representation.domainModule === "audiobooks"
            ? "native-audiobook"
            : "native-reader";
      await this.savePositionInTransaction(
        tx,
        occurrence.id,
        work,
        {
          sourceType,
          sourceKey,
          position: anchor,
          mappingQuality: "independent",
          manifestationId: representation.manifestationId,
          representationId,
          observedAt: now.toISOString(),
        },
        now,
      );

      const nextStatus: ReadingStatus = options.replay
        ? record
          ? fromCanonicalWorkStatus(record.status)
          : options.completed
            ? "finished"
            : "reading"
        : options.completed
          ? "finished"
          : occurrence.status === "completed"
            ? record
              ? fromCanonicalWorkStatus(record.status)
              : "finished"
            : "reading";
      const canonicalStatus = toCanonicalWorkStatus(nextStatus);
      await tx
        .insert(schema.workConsumptionRecords)
        .values({
          id: generateId(),
          userId,
          workType: work.workType,
          workId: work.workId,
          status: canonicalStatus,
          currentOccurrenceId: occurrence.id,
          lastActivityAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.workConsumptionRecords.userId,
            schema.workConsumptionRecords.workType,
            schema.workConsumptionRecords.workId,
          ],
          set: {
            status: canonicalStatus,
            currentOccurrenceId: occurrence.id,
            lastActivityAt: now,
            updatedAt: now,
          },
        });
      if (work.workType === "comic" && options.completed && !options.replay) {
        completedOccurrenceId = occurrence.id;
      }
    });
    if (completedOccurrenceId) {
      await this.statsRecorder?.record({
        userId,
        kind: "completed",
        subjectType: work.workType,
        subjectId: work.workId,
        occurredAt: now,
        value: 1,
        unit: "count",
        source: "consumption_occurrences",
        sourceKey: completedOccurrenceId,
      });
    }
  }
}
