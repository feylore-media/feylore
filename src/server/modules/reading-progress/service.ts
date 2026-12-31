import { comicEquivalence } from "../comics/equivalence.js";
import { eq, and, desc } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import type {
  ReadingLocator,
  ReadingProgressPublic,
  ReadingProgressUpdate,
} from "../../../shared/reading-progress.js";
import {
  deriveTotalProgression,
  readingLocatorSchema,
  resolveReadingCompletion,
} from "../../../shared/reading-progress.js";
import { toStoredReadingLocator } from "../../../shared/progress-locator.js";
import { fromLegacyLocatorJson } from "../../../shared/locator/index.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { RepresentationService } from "../representations/service.js";
import { resolveWorkFromRepresentation } from "./resolve-work.js";
import { resolveProgressConflict } from "./conflict.js";
import type { StatsFactRecorder } from "../stats/facts.js";
import type { ReadingHistoryService } from "../reading-history/service.js";

function extractReadingLocator(
  row: typeof schema.representationProgress.$inferSelect,
): ReadingLocator {
  const prov = row.nativeProvenanceJson as {
    rawValue?: Record<string, unknown>;
  } | null;
  const candidate = prov?.rawValue ?? row.locatorJson;
  const parsed = readingLocatorSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  const loc = row.locatorJson as {
    href?: string;
    title?: string;
    locations?: {
      progression?: number;
      totalProgression?: number;
      position?: number;
      otherLocations?: { pageIndex?: number; pageHalf?: "left" | "right" };
    };
  };
  return readingLocatorSchema.parse({
    href: loc.href,
    title: loc.title,
    progression: loc.locations?.progression,
    totalProgression: loc.locations?.totalProgression,
    position: loc.locations?.position,
    pageIndex: loc.locations?.otherLocations?.pageIndex,
    pageHalf: loc.locations?.otherLocations?.pageHalf,
  });
}

export class ReadingProgressService {
  private readingHistory?: ReadingHistoryService;

  constructor(
    private readonly db: Database,
    private readonly libraryMembership: LibraryMembershipService,
    private readonly representations: RepresentationService,
    private readonly statsRecorder?: StatsFactRecorder,
  ) {}

  setReadingHistoryService(service: ReadingHistoryService) {
    this.readingHistory = service;
  }

  async ensureRepresentationAccess(userId: string, representationId: string) {
    const work = await resolveWorkFromRepresentation(this.db, representationId);
    const memberships = await this.libraryMembership.listForUser(
      userId,
      work.workType,
      work.workId,
    );
    if (!memberships.some((m) => m.targetId === work.workId)) {
      throw new ForbiddenError("Work not in your library");
    }
    const rep = await this.representations.get(representationId);
    if (rep.unavailableAt) {
      throw new NotFoundError("Representation unavailable");
    }
    return work;
  }

  private toPublic(
    row: typeof schema.representationProgress.$inferSelect,
  ): ReadingProgressPublic {
    const locator = extractReadingLocator(row);
    const completionSource =
      row.sourceType === "client" ||
      row.sourceType === "locator" ||
      row.sourceType === "manual"
        ? row.sourceType
        : null;
    return {
      representationId: row.representationId ?? "",
      workType: row.workType,
      workId: row.workId,
      locator,
      version: row.version,
      startedAt: (row.startedAt ?? row.updatedAt).toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      clientUpdatedAt: row.clientUpdatedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      completionSource: row.completedAt ? completionSource : null,
      lastDeviceId: row.deviceId,
      lastClientId: row.clientId,
      totalProgression: deriveTotalProgression(locator),
    };
  }

  async getProgress(
    userId: string,
    representationId: string,
  ): Promise<ReadingProgressPublic | null> {
    const anchor =
      (await comicEquivalence(this.db, representationId))?.source ??
      representationId;
    const row = await this.db.query.representationProgress.findFirst({
      where: and(
        eq(schema.representationProgress.userId, userId),
        eq(schema.representationProgress.representationId, anchor),
      ),
    });
    return row ? { ...this.toPublic(row), representationId } : null;
  }

  async listProgressForWork(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<ReadingProgressPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.representationProgress)
      .where(
        and(
          eq(schema.representationProgress.userId, userId),
          eq(schema.representationProgress.workType, workType),
          eq(schema.representationProgress.workId, workId),
        ),
      )
      .orderBy(desc(schema.representationProgress.updatedAt));
    return rows.map((r) => this.toPublic(r));
  }

  async getPrimaryProgressForWork(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<{
    progress: ReadingProgressPublic;
    representationId: string;
  } | null> {
    if (this.readingHistory) {
      const history = await this.readingHistory.getHistory(
        userId,
        workType,
        workId,
      );
      const currentPositions =
        history.record?.currentOccurrence?.positions ?? [];
      const nativePosition = [...currentPositions]
        .filter(
          (position) =>
            position.sourceType.startsWith("native-") &&
            position.representationId != null,
        )
        .sort(
          (a, b) =>
            new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime(),
        )[0];
      if (!nativePosition?.representationId) return null;
      const progress = await this.getProgress(
        userId,
        nativePosition.representationId,
      );
      return progress
        ? {
            progress,
            representationId: nativePosition.representationId,
          }
        : null;
    }

    const rows = await this.listProgressForWork(userId, workType, workId);
    if (rows.length === 0) return null;

    const incomplete = rows.filter((r) => !r.completedAt);
    const pool = incomplete.length > 0 ? incomplete : rows;
    const best = pool[0]!;
    return { progress: best, representationId: best.representationId };
  }

  async setProgress(
    userId: string,
    representationId: string,
    update: ReadingProgressUpdate,
  ): Promise<
    | { accepted: true; progress: ReadingProgressPublic }
    | { accepted: false; reason: "stale"; current: ReadingProgressPublic }
    | { accepted: true; idempotent: true; progress: ReadingProgressPublic }
  > {
    await this.ensureRepresentationAccess(userId, representationId);
    const work = await resolveWorkFromRepresentation(this.db, representationId);

    if (work.workType === "comic") {
      const pair = await comicEquivalence(this.db, representationId);
      if (pair && pair.source !== representationId) {
        const result = await this.setProgress(userId, pair.source, update);
        return result.accepted
          ? {
              ...result,
              progress: { ...result.progress, representationId },
            }
          : {
              ...result,
              current: { ...result.current, representationId },
            };
      }
    }

    const locator = readingLocatorSchema.parse(update.locator);
    const clientUpdatedAt = update.clientUpdatedAt
      ? new Date(update.clientUpdatedAt)
      : null;

    const existing = await this.db.query.representationProgress.findFirst({
      where: and(
        eq(schema.representationProgress.userId, userId),
        eq(schema.representationProgress.representationId, representationId),
      ),
    });

    if (existing) {
      const storedLocator = extractReadingLocator(existing);
      const conflict = resolveProgressConflict({
        storedClientUpdatedAt: existing.clientUpdatedAt,
        storedVersion: existing.version,
        storedLocator,
        storedIdempotencyKey: existing.lastIdempotencyKey,
        incomingClientUpdatedAt: clientUpdatedAt,
        incomingIdempotencyKey: update.idempotencyKey ?? null,
        incomingLocator: locator,
      });

      if (conflict.action === "reject_stale") {
        return {
          accepted: false,
          reason: "stale",
          current: this.toPublic(existing),
        };
      }

      if (conflict.action === "idempotent") {
        await this.readingHistory?.recordRepresentationProgress(
          userId,
          work,
          representationId,
          storedLocator,
          {
            completed: existing.completedAt != null,
            reopened: false,
            deviceId: update.deviceId,
            clientId: update.clientId,
            observedAt: existing.clientUpdatedAt,
            replay: true,
          },
        );
        return {
          accepted: true,
          idempotent: true,
          progress: this.toPublic(existing),
        };
      }

      const mergedLocator = conflict.locator;
      const completion = resolveReadingCompletion(
        mergedLocator,
        update.completed,
      );
      const wasCompleted = existing.completedAt != null;
      const nowCompleted = completion.completed;
      const eventType =
        !wasCompleted && nowCompleted
          ? "completed"
          : wasCompleted && !nowCompleted
            ? "reopened"
            : "updated";

      const completedAt = nowCompleted
        ? (existing.completedAt ?? new Date())
        : null;
      const completionSource = nowCompleted
        ? (completion.source ?? "feylore")
        : "feylore";

      if (
        work.workType !== "comic" &&
        eventType === "completed" &&
        completedAt
      ) {
        await this.statsRecorder?.record({
          userId,
          kind: "completed",
          subjectType: work.workType,
          subjectId: work.workId,
          occurredAt: completedAt,
          value: 1,
          unit: "count",
          source: "reading",
          sourceKey: `${work.workType}:${work.workId}`,
        });
      }

      const stored = toStoredReadingLocator(mergedLocator) as Record<
        string,
        unknown
      >;
      const canonical =
        (fromLegacyLocatorJson(stored) as Record<string, unknown> | null) ??
        stored;

      await this.db
        .update(schema.representationProgress)
        .set({
          locatorJson: canonical,
          nativeProvenanceJson: {
            scheme: "readium",
            rawValue: stored,
            receivedAt: new Date().toISOString(),
          },
          updatedAt: new Date(),
          clientUpdatedAt,
          completedAt,
          sourceType: completionSource,
          version: existing.version + 1,
          deviceId: update.deviceId ?? existing.deviceId,
          clientId: update.clientId ?? existing.clientId,
          lastIdempotencyKey:
            update.idempotencyKey ?? existing.lastIdempotencyKey,
        })
        .where(eq(schema.representationProgress.id, existing.id));

      await this.db.insert(schema.progressObservations).values({
        id: generateId(),
        userId,
        workType: work.workType,
        workId: work.workId,
        representationId,
        sourceType: eventType,
        deviceId: update.deviceId ?? null,
        clientId: update.clientId ?? null,
        idempotencyKey: update.idempotencyKey ?? null,
        locatorJson: canonical,
        mappingQuality: "exact",
        clientObservedAt: clientUpdatedAt,
        receivedAt: new Date(),
        outcome: "accepted",
      });

      const updated = await this.db.query.representationProgress.findFirst({
        where: eq(schema.representationProgress.id, existing.id),
      });
      await this.readingHistory?.recordRepresentationProgress(
        userId,
        work,
        representationId,
        mergedLocator,
        {
          completed: nowCompleted,
          reopened: eventType === "reopened",
          deviceId: update.deviceId,
          clientId: update.clientId,
          observedAt: clientUpdatedAt,
        },
      );
      return { accepted: true, progress: this.toPublic(updated!) };
    }

    const completion = resolveReadingCompletion(locator, update.completed);
    const id = generateId();
    const stored = toStoredReadingLocator(locator) as Record<string, unknown>;
    const canonical =
      (fromLegacyLocatorJson(stored) as Record<string, unknown> | null) ??
      stored;
    const now = new Date();

    if (completion.completed && work.workType !== "comic") {
      await this.statsRecorder?.record({
        userId,
        kind: "completed",
        subjectType: work.workType,
        subjectId: work.workId,
        occurredAt: now,
        value: 1,
        unit: "count",
        source: "reading",
        sourceKey: `${work.workType}:${work.workId}`,
      });
    }

    await this.db.insert(schema.representationProgress).values({
      id,
      userId,
      representationId,
      isFilelessManual: false,
      workType: work.workType,
      workId: work.workId,
      locatorJson: canonical,
      nativeProvenanceJson: {
        scheme: "readium",
        rawValue: stored,
        receivedAt: now.toISOString(),
      },
      mappingQuality: "exact",
      clientUpdatedAt,
      startedAt: now,
      completedAt: completion.completed ? now : null,
      sourceType: completion.source ?? "feylore",
      version: 1,
      deviceId: update.deviceId,
      clientId: update.clientId,
      lastIdempotencyKey: update.idempotencyKey,
      updatedAt: now,
    });

    await this.db.insert(schema.progressObservations).values({
      id: generateId(),
      userId,
      workType: work.workType,
      workId: work.workId,
      representationId,
      sourceType: completion.completed ? "completed" : "updated",
      deviceId: update.deviceId ?? null,
      clientId: update.clientId ?? null,
      idempotencyKey: update.idempotencyKey ?? null,
      locatorJson: canonical,
      mappingQuality: "exact",
      clientObservedAt: clientUpdatedAt,
      receivedAt: now,
      outcome: "accepted",
    });

    const created = await this.db.query.representationProgress.findFirst({
      where: eq(schema.representationProgress.id, id),
    });
    await this.readingHistory?.recordRepresentationProgress(
      userId,
      work,
      representationId,
      locator,
      {
        completed: completion.completed,
        reopened: false,
        deviceId: update.deviceId,
        clientId: update.clientId,
        observedAt: clientUpdatedAt,
      },
    );
    return { accepted: true, progress: this.toPublic(created!) };
  }

  async listWorkIdsWithProgress(
    userId: string,
    workType: string,
  ): Promise<Map<string, Date>> {
    const rows = await this.db
      .select({
        workId: schema.representationProgress.workId,
        updatedAt: schema.representationProgress.updatedAt,
      })
      .from(schema.representationProgress)
      .where(
        and(
          eq(schema.representationProgress.userId, userId),
          eq(schema.representationProgress.workType, workType),
        ),
      );
    const map = new Map<string, Date>();
    for (const row of rows) {
      const prev = map.get(row.workId);
      if (!prev || row.updatedAt > prev) {
        map.set(row.workId, row.updatedAt);
      }
    }
    return map;
  }
}
