import { ConflictError } from "../../../shared/errors.js";
import { sql, eq, and, desc, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import type { ReadingLocator } from "../../../shared/books.js";
import type { ProgressLocator } from "../../../shared/progress-locator.js";
import { normalizeReadingLocatorFragment } from "../../../shared/reading-position.js";
import {
  isReadingProgressLocator,
  normalizeProgressLocator,
  toStoredReadingLocator,
} from "../../../shared/progress-locator.js";
import { fromLegacyLocatorJson } from "../../../shared/locator/index.js";
import type { StatsFactRecorder } from "../stats/facts.js";

// The row identity changes on recreation and xmin changes on every committed
// update, including two seeks made within one millisecond.
const progressRevision = sql<string>`md5(representation_progress.id::text || ':' || representation_progress.xmin::text)`;

export class UserStateService {
  constructor(
    private readonly db: Database,
    private readonly statsRecorder?: StatsFactRecorder,
  ) {}

  async favoriteIds(userId: string, subjectType: string) {
    const rows = await this.db.query.userFavorites.findMany({
      columns: { subjectId: true },
      where: and(
        eq(schema.userFavorites.userId, userId),
        eq(schema.userFavorites.subjectType, subjectType),
      ),
    });
    return new Set(rows.map((row) => row.subjectId));
  }

  async getFavorite(userId: string, subjectType: string, subjectId: string) {
    const row = await this.db.query.userFavorites.findFirst({
      where: and(
        eq(schema.userFavorites.userId, userId),
        eq(schema.userFavorites.subjectType, subjectType),
        eq(schema.userFavorites.subjectId, subjectId),
      ),
    });
    return !!row;
  }

  async setFavorite(
    userId: string,
    subjectType: string,
    subjectId: string,
    favorite: boolean,
  ) {
    if (favorite) {
      await this.db
        .insert(schema.userFavorites)
        .values({ userId, subjectType, subjectId })
        .onConflictDoNothing();
    } else {
      await this.db
        .delete(schema.userFavorites)
        .where(
          and(
            eq(schema.userFavorites.userId, userId),
            eq(schema.userFavorites.subjectType, subjectType),
            eq(schema.userFavorites.subjectId, subjectId),
          ),
        );
    }
  }

  async getRating(userId: string, subjectType: string, subjectId: string) {
    const row = await this.db.query.userRatings.findFirst({
      where: and(
        eq(schema.userRatings.userId, userId),
        eq(schema.userRatings.subjectType, subjectType),
        eq(schema.userRatings.subjectId, subjectId),
      ),
    });
    return row?.rating ?? null;
  }

  async setRating(
    userId: string,
    subjectType: string,
    subjectId: string,
    rating: number | null,
    options?: {
      sourceScale?: "5_star_half" | "5_star_whole" | "10_point" | "advanced";
      sourceValue?: number;
      externalProvenance?: Record<string, unknown> | null;
      preserveMorePreciseLocal?: boolean;
    },
  ) {
    if (rating === null) {
      await this.db
        .delete(schema.userRatings)
        .where(
          and(
            eq(schema.userRatings.userId, userId),
            eq(schema.userRatings.subjectType, subjectType),
            eq(schema.userRatings.subjectId, subjectId),
          ),
        );
      await this.statsRecorder?.deleteRated(userId, subjectType, subjectId);
      return;
    }

    const sourceScale = options?.sourceScale ?? "5_star_half";
    const sourceValue = options?.sourceValue ?? rating;
    const canonicalScore =
      sourceScale === "10_point"
        ? Math.round(Math.max(0, Math.min(100, sourceValue * 10)) * 100) / 100
        : Math.round(Math.max(0, Math.min(100, rating * 20)) * 100) / 100;
    const starValue = Math.round((canonicalScore / 20) * 100) / 100;

    if (options?.preserveMorePreciseLocal) {
      const existing = await this.db.query.userRatings.findFirst({
        where: and(
          eq(schema.userRatings.userId, userId),
          eq(schema.userRatings.subjectType, subjectType),
          eq(schema.userRatings.subjectId, subjectId),
        ),
      });
      if (existing) {
        const localCanonical = existing.canonicalScore ?? existing.rating * 20;
        const incomingAs10 = canonicalScore / 10;
        const localAs10 = localCanonical / 10;
        if (
          sourceScale === "10_point" &&
          Math.round(localAs10) === Math.round(incomingAs10) &&
          Math.abs(localAs10 - Math.round(localAs10)) > 0.001
        ) {
          return;
        }
        if (
          sourceScale === "5_star_half" &&
          Math.abs(Math.round((localCanonical / 20) * 2) / 2 - starValue) <
            0.001 &&
          Math.abs(localCanonical - canonicalScore) > 0.01
        ) {
          return;
        }
      }
    }

    const now = new Date();
    await this.db
      .insert(schema.userRatings)
      .values({
        userId,
        subjectType,
        subjectId,
        rating: starValue,
        canonicalScore,
        sourceScale,
        sourceValue,
        externalProvenanceJson: options?.externalProvenance ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.userRatings.userId,
          schema.userRatings.subjectType,
          schema.userRatings.subjectId,
        ],
        set: {
          rating: starValue,
          canonicalScore,
          sourceScale,
          sourceValue,
          externalProvenanceJson: options?.externalProvenance ?? null,
          updatedAt: now,
        },
      });
    await this.statsRecorder?.recordRated({
      userId,
      kind: "rated",
      subjectType,
      subjectId,
      occurredAt: now,
      value: starValue,
      unit: "stars",
      ratingScale: 5,
      source: "user_rating",
      sourceKey: `${subjectType}:${subjectId}`,
    });
  }

  async getProgress(userId: string, subjectType: string, subjectId: string) {
    const p = schema.representationProgress;
    const [row] = await this.db
      .select({
        locatorJson: p.locatorJson,
        nativeProvenanceJson: p.nativeProvenanceJson,
        representationId: p.representationId,
        updatedAt: p.updatedAt,
        completedAt: p.completedAt,
        revision: progressRevision,
      })
      .from(p)
      .where(
        and(
          eq(p.userId, userId),
          eq(p.workType, subjectType),
          eq(p.workId, subjectId),
        ),
      )
      .orderBy(desc(p.updatedAt))
      .limit(1);
    if (!row) return null;
    const raw = row.locatorJson as Record<string, unknown>;
    const prov = row.nativeProvenanceJson as {
      rawValue?: Record<string, unknown>;
    } | null;
    const locatorInput =
      raw.kind === "playback" || raw.kind === "reading"
        ? raw
        : prov?.rawValue &&
            (prov.rawValue.kind === "playback" ||
              prov.rawValue.kind === "reading")
          ? prov.rawValue
          : raw;
    return {
      locator: normalizeProgressLocator(locatorInput),
      representationId: row.representationId,
      updatedAt: row.updatedAt.toISOString(),
      revision: row.revision,
    };
  }

  /** @deprecated Use ConsumptionProgressService instead */
  async getReadingProgress(
    userId: string,
    subjectType: string,
    subjectId: string,
  ) {
    const progress = await this.getProgress(userId, subjectType, subjectId);
    if (!progress || !isReadingProgressLocator(progress.locator)) return null;
    const { kind, ...locator } = progress.locator;
    void kind;
    return {
      locator: locator as ReadingLocator,
      representationId: progress.representationId,
      updatedAt: progress.updatedAt,
    };
  }

  async setProgress(
    userId: string,
    subjectType: string,
    subjectId: string,
    locator: ProgressLocator,
    representationId?: string,
    expectedRevision?: string | null,
  ) {
    const p = schema.representationProgress;
    const repId = representationId ?? null;
    const canonical =
      fromLegacyLocatorJson(locator as unknown as Record<string, unknown>) ??
      (locator as unknown as Record<string, unknown>);
    const nativeProvenance = {
      scheme: locator.kind === "playback" ? "gpodder_seconds" : "readium",
      rawValue: locator as unknown as Record<string, unknown>,
      receivedAt: new Date().toISOString(),
    };
    const isCompleted =
      locator.kind === "playback" ? Boolean(locator.completed) : false;

    if (expectedRevision !== undefined) {
      if (expectedRevision === null) {
        const existing = await this.db.query.representationProgress.findFirst({
          where: and(
            eq(p.userId, userId),
            eq(p.workType, subjectType),
            eq(p.workId, subjectId),
            repId ? eq(p.representationId, repId) : isNull(p.representationId),
          ),
          columns: { id: true },
        });
        if (existing) {
          throw new ConflictError(
            "Playback position changed. Review the latest position.",
          );
        }
        await this.db.insert(p).values({
          id: generateId(),
          userId,
          workType: subjectType,
          workId: subjectId,
          representationId: repId,
          isFilelessManual: repId === null,
          locatorJson: canonical as Record<string, unknown>,
          nativeProvenanceJson: nativeProvenance,
          mappingQuality: "exact",
          completedAt: isCompleted ? new Date() : null,
          sourceType: locator.kind === "playback" ? "playback" : "feylore",
          updatedAt: new Date(),
        });
        return;
      }

      const changed = await this.db
        .update(p)
        .set({
          locatorJson: canonical as Record<string, unknown>,
          nativeProvenanceJson: nativeProvenance,
          representationId: repId,
          completedAt: isCompleted ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(p.userId, userId),
            eq(p.workType, subjectType),
            eq(p.workId, subjectId),
            eq(progressRevision, expectedRevision),
          ),
        )
        .returning({ id: p.id });
      if (!changed.length) {
        throw new ConflictError(
          "Playback position changed. Review the latest position.",
        );
      }
      return;
    }

    const existing = await this.db.query.representationProgress.findFirst({
      where: repId
        ? and(eq(p.userId, userId), eq(p.representationId, repId))
        : and(
            eq(p.userId, userId),
            eq(p.workType, subjectType),
            eq(p.workId, subjectId),
            isNull(p.representationId),
            eq(p.isFilelessManual, true),
          ),
      columns: { id: true, version: true },
    });

    if (existing) {
      await this.db
        .update(p)
        .set({
          locatorJson: canonical as Record<string, unknown>,
          nativeProvenanceJson: nativeProvenance,
          version: existing.version + 1,
          completedAt: isCompleted ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(eq(p.id, existing.id));
    } else {
      await this.db.insert(p).values({
        id: generateId(),
        userId,
        workType: subjectType,
        workId: subjectId,
        representationId: repId,
        isFilelessManual: repId === null,
        locatorJson: canonical as Record<string, unknown>,
        nativeProvenanceJson: nativeProvenance,
        mappingQuality: "exact",
        completedAt: isCompleted ? new Date() : null,
        sourceType: locator.kind === "playback" ? "playback" : "feylore",
        updatedAt: new Date(),
      });
    }
  }

  /** @deprecated Use ConsumptionProgressService instead */
  async setReadingProgress(
    userId: string,
    subjectType: string,
    subjectId: string,
    locator: ReadingLocator,
    representationId?: string,
  ) {
    await this.setProgress(
      userId,
      subjectType,
      subjectId,
      toStoredReadingLocator(locator),
      representationId,
    );
  }

  async addHistory(
    userId: string,
    subjectType: string,
    subjectId: string,
    eventType: string,
    payload?: Record<string, unknown>,
  ) {
    await this.db.insert(schema.progressObservations).values({
      id: generateId(),
      userId,
      workType: subjectType,
      workId: subjectId,
      sourceType: eventType,
      locatorJson: payload ?? {},
      mappingQuality: "exact",
      receivedAt: new Date(),
      outcome: "accepted",
    });
  }

  async listHistory(
    userId: string,
    subjectType: string,
    subjectId: string,
    limit = 50,
  ) {
    const rows = await this.db
      .select()
      .from(schema.progressObservations)
      .where(
        and(
          eq(schema.progressObservations.userId, userId),
          eq(schema.progressObservations.workType, subjectType),
          eq(schema.progressObservations.workId, subjectId),
        ),
      )
      .orderBy(desc(schema.progressObservations.receivedAt))
      .limit(limit);
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      subjectType: r.workType,
      subjectId: r.workId,
      eventType: r.sourceType,
      payload: r.locatorJson,
      occurredAt: r.receivedAt,
    }));
  }

  async listRecentHistoryByEventTypes(
    userId: string,
    eventTypes: string[],
    limit = 50,
  ) {
    if (eventTypes.length === 0) return [];
    const rows = await this.db
      .select()
      .from(schema.progressObservations)
      .where(
        and(
          eq(schema.progressObservations.userId, userId),
          inArray(schema.progressObservations.sourceType, eventTypes),
        ),
      )
      .orderBy(desc(schema.progressObservations.receivedAt))
      .limit(limit);
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      subjectType: r.workType,
      subjectId: r.workId,
      eventType: r.sourceType,
      payload: r.locatorJson,
      occurredAt: r.receivedAt,
    }));
  }

  async listBookmarks(userId: string, subjectType: string, subjectId: string) {
    const rows = await this.db
      .select()
      .from(schema.userBookmarks)
      .where(
        and(
          eq(schema.userBookmarks.userId, userId),
          eq(schema.userBookmarks.subjectType, subjectType),
          eq(schema.userBookmarks.subjectId, subjectId),
        ),
      );
    return rows.map((r) => this.toPublicBookmark(r));
  }

  async createBookmark(
    userId: string,
    subjectType: string,
    subjectId: string,
    input: {
      label?: string;
      locator: ReadingLocator;
      representationId?: string;
    },
  ) {
    const id = generateId();
    await this.db.insert(schema.userBookmarks).values({
      id,
      userId,
      subjectType,
      subjectId,
      label: input.label,
      locatorJson: normalizeReadingLocatorFragment(input.locator),
      representationId: input.representationId,
    });
    const row = await this.db.query.userBookmarks.findFirst({
      where: eq(schema.userBookmarks.id, id),
    });
    return this.toPublicBookmark(row!);
  }

  async deleteBookmark(userId: string, bookmarkId: string) {
    await this.db
      .delete(schema.userBookmarks)
      .where(
        and(
          eq(schema.userBookmarks.id, bookmarkId),
          eq(schema.userBookmarks.userId, userId),
        ),
      );
  }

  async listAnnotations(
    userId: string,
    subjectType: string,
    subjectId: string,
  ) {
    const rows = await this.db
      .select()
      .from(schema.userAnnotations)
      .where(
        and(
          eq(schema.userAnnotations.userId, userId),
          eq(schema.userAnnotations.subjectType, subjectType),
          eq(schema.userAnnotations.subjectId, subjectId),
        ),
      );
    return rows.map((r) => this.toPublicAnnotation(r));
  }

  async getAnnotation(userId: string, annotationId: string) {
    const row = await this.db.query.userAnnotations.findFirst({
      where: and(
        eq(schema.userAnnotations.id, annotationId),
        eq(schema.userAnnotations.userId, userId),
      ),
    });
    return row ? this.toPublicAnnotation(row) : null;
  }

  async createAnnotation(
    userId: string,
    subjectType: string,
    subjectId: string,
    input: {
      locator: ReadingLocator;
      highlightText?: string;
      note?: string;
      color?: string;
      representationId?: string;
    },
  ) {
    const id = generateId();
    await this.db.insert(schema.userAnnotations).values({
      id,
      userId,
      subjectType,
      subjectId,
      locatorJson: normalizeReadingLocatorFragment(input.locator),
      highlightText: input.highlightText,
      note: input.note,
      color: input.color,
      representationId: input.representationId,
    });
    const row = await this.db.query.userAnnotations.findFirst({
      where: eq(schema.userAnnotations.id, id),
    });
    return this.toPublicAnnotation(row!);
  }

  async updateAnnotation(
    userId: string,
    annotationId: string,
    input: Partial<{
      locator: ReadingLocator;
      highlightText: string;
      note: string;
      color: string;
      representationId: string;
    }>,
  ) {
    const { locator, ...fields } = input;
    await this.db
      .update(schema.userAnnotations)
      .set({
        ...fields,
        ...(locator
          ? { locatorJson: normalizeReadingLocatorFragment(locator) }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.userAnnotations.id, annotationId),
          eq(schema.userAnnotations.userId, userId),
        ),
      );
    const row = await this.db.query.userAnnotations.findFirst({
      where: eq(schema.userAnnotations.id, annotationId),
    });
    return row ? this.toPublicAnnotation(row) : null;
  }

  async deleteAnnotation(userId: string, annotationId: string) {
    await this.db
      .delete(schema.userAnnotations)
      .where(
        and(
          eq(schema.userAnnotations.id, annotationId),
          eq(schema.userAnnotations.userId, userId),
        ),
      );
  }

  toPublicBookmark(row: typeof schema.userBookmarks.$inferSelect) {
    return {
      id: row.id,
      label: row.label,
      locator: normalizeReadingLocatorFragment(
        row.locatorJson as ReadingLocator,
      ),
      representationId: row.representationId,
      createdAt: row.createdAt.toISOString(),
    };
  }

  toPublicAnnotation(row: typeof schema.userAnnotations.$inferSelect) {
    return {
      id: row.id,
      locator: normalizeReadingLocatorFragment(
        row.locatorJson as ReadingLocator,
      ),
      highlightText: row.highlightText,
      note: row.note,
      color: row.color,
      representationId: row.representationId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
