import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError } from "../../../shared/errors.js";
import {
  normalizeCanonicalLocator,
  type CanonicalLocator,
  type NativeLocatorProvenance,
} from "../../../shared/locator/index.js";
import type {
  ContentVisibility,
  WorkSnapshot,
} from "../../../shared/consumption.js";
import { generateId } from "../../security/crypto.js";
import type { ContentAudiencePolicyService } from "../audience/policy.js";
import { resolveDirectEquivalentWorks } from "../consumption-progress/service.js";
import { cleanupJournalMentions } from "../ratings/user-reviews-service.js";

export type JournalProjectionKind =
  | "note"
  | "quote"
  | "highlight"
  | "annotation"
  | "bookmark"
  | "rating"
  | "review";

export interface JournalProjectionItem {
  id: string;
  kind: JournalProjectionKind;
  userId: string;
  workType: string | null;
  workId: string | null;
  title: string | null;
  content: string | null;
  note: string | null;
  locator: Record<string, unknown> | null;
  visibility: ContentVisibility;
  federateEnabled: boolean;
  spoilerProtected: boolean;
  sourceType: string;
  representationId: string | null;
  occurrenceId: string | null;
  isEquivalentWork: boolean;
  workSnapshot?: WorkSnapshot | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateJournalEntryInput {
  workType?: string | null;
  workId?: string | null;
  kind: "note" | "quote" | "highlight";
  content: string;
  note?: string | null;
  occurrenceId?: string | null;
  manifestationId?: string | null;
  representationId?: string | null;
  locator?: CanonicalLocator | null;
  nativeProvenance?: NativeLocatorProvenance | null;
  visibility?: ContentVisibility;
  federateEnabled?: boolean;
  workSnapshot?: WorkSnapshot | null;
}

export interface UpdateJournalEntryInput {
  content?: string;
  note?: string | null;
  visibility?: ContentVisibility;
  federateEnabled?: boolean;
  locator?: CanonicalLocator | null;
}

/**
 * Canonical Journal service (standalone + Work-level + equivalent-Work projection).
 * - Preserves distinct semantic records (notes/quotes/highlights, bookmarks,
 *   annotations, ratings, reviews) without duplicating rows.
 * - Ownership is inherent to authenticated accounts (no library write permission needed).
 */
export class JournalService {
  constructor(
    private readonly db: Database,
    private readonly audience: ContentAudiencePolicyService,
  ) {}

  async createEntry(userId: string, input: CreateJournalEntryInput) {
    const now = new Date();
    const { visibility, federateEnabled } = this.audience.normalizeVisibility(
      input.visibility ?? "private",
      input.federateEnabled ?? false,
    );
    const locator = input.locator
      ? normalizeCanonicalLocator(input.locator)
      : null;

    const [created] = await this.db
      .insert(schema.journalEntries)
      .values({
        id: generateId(),
        userId,
        subjectType: input.workType ?? null,
        subjectId: input.workId ?? null,
        kind: input.kind,
        content: input.content,
        note: input.note ?? null,
        occurrenceId: input.occurrenceId ?? null,
        manifestationId: input.manifestationId ?? null,
        representationId: input.representationId ?? null,
        locationJson: locator as unknown as Record<string, unknown> | null,
        nativeProvenanceJson: (input.nativeProvenance ??
          null) as unknown as Record<string, unknown> | null,
        mappingQuality: locator ? "exact" : "independent",
        sourceType: "feylore",
        visibility,
        federateEnabled,
        workSnapshotJson:
          (input.workSnapshot as unknown as Record<string, unknown>) ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return created!;
  }

  async updateEntry(
    userId: string,
    entryId: string,
    input: UpdateJournalEntryInput,
  ) {
    const existing = await this.db.query.journalEntries.findFirst({
      where: and(
        eq(schema.journalEntries.id, entryId),
        eq(schema.journalEntries.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Journal entry not found");

    const nextVis = input.visibility
      ? this.audience.normalizeVisibility(
          input.visibility,
          input.federateEnabled ?? false,
        )
      : null;

    // Privatizing an entry MUST immediately clean up any journal mentions
    if (nextVis?.visibility === "private") {
      await cleanupJournalMentions(this.db, entryId);
    }

    const [updated] = await this.db
      .update(schema.journalEntries)
      .set({
        content: input.content ?? existing.content,
        note: input.note !== undefined ? input.note : existing.note,
        ...(nextVis
          ? {
              visibility: nextVis.visibility,
              federateEnabled: nextVis.federateEnabled,
            }
          : {}),
        locationJson:
          input.locator !== undefined
            ? ((input.locator
                ? normalizeCanonicalLocator(input.locator)
                : null) as unknown as Record<string, unknown> | null)
            : existing.locationJson,
        updatedAt: new Date(),
      })
      .where(eq(schema.journalEntries.id, entryId))
      .returning();

    return updated!;
  }

  async deleteEntry(userId: string, entryId: string) {
    const existing = await this.db.query.journalEntries.findFirst({
      where: and(
        eq(schema.journalEntries.id, entryId),
        eq(schema.journalEntries.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Journal entry not found");

    await cleanupJournalMentions(this.db, entryId);
    await this.db
      .delete(schema.journalEntries)
      .where(eq(schema.journalEntries.id, entryId));

    return { deletedId: entryId };
  }

  /**
   * Unified Work-level Journal projection for the owner.
   * Surfaces eligible entries from the requested Work + direct 1-hop verified
   * equivalent Works (`unabridged_same_text` only — never adaptations!).
   * Never duplicates rows across representations.
   */
  async projectWorkJournal(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<JournalProjectionItem[]> {
    const equivalents = await resolveDirectEquivalentWorks(this.db, {
      workType,
      workId,
    });
    const targets = [{ workType, workId, isEq: false }].concat(
      equivalents.map((e) => ({ ...e, isEq: true })),
    );
    const eqKeySet = new Set(
      equivalents.map((e) => `${e.workType}:${e.workId}`),
    );

    const subjectPred = (typeCol: AnyPgColumn, idCol: AnyPgColumn) =>
      or(
        ...targets.map((t) =>
          and(eq(typeCol, t.workType), eq(idCol, t.workId)),
        ),
      );

    const [entries, bookmarks, annotations, ratings, reviews] =
      await Promise.all([
        this.db
          .select()
          .from(schema.journalEntries)
          .where(
            and(
              eq(schema.journalEntries.userId, userId),
              subjectPred(
                schema.journalEntries.subjectType,
                schema.journalEntries.subjectId,
              ),
            ),
          )
          .orderBy(desc(schema.journalEntries.createdAt)),
        this.db
          .select()
          .from(schema.userBookmarks)
          .where(
            and(
              eq(schema.userBookmarks.userId, userId),
              subjectPred(
                schema.userBookmarks.subjectType,
                schema.userBookmarks.subjectId,
              ),
            ),
          )
          .orderBy(desc(schema.userBookmarks.createdAt)),
        this.db
          .select()
          .from(schema.userAnnotations)
          .where(
            and(
              eq(schema.userAnnotations.userId, userId),
              subjectPred(
                schema.userAnnotations.subjectType,
                schema.userAnnotations.subjectId,
              ),
            ),
          )
          .orderBy(desc(schema.userAnnotations.createdAt)),
        this.db
          .select()
          .from(schema.userRatings)
          .where(
            and(
              eq(schema.userRatings.userId, userId),
              subjectPred(
                schema.userRatings.subjectType,
                schema.userRatings.subjectId,
              ),
            ),
          ),
        this.db
          .select()
          .from(schema.userReviews)
          .where(
            and(
              eq(schema.userReviews.userId, userId),
              subjectPred(
                schema.userReviews.workType,
                schema.userReviews.workId,
              ),
            ),
          ),
      ]);

    const items: JournalProjectionItem[] = [];

    for (const e of entries) {
      const k = `${e.subjectType}:${e.subjectId}`;
      items.push({
        id: e.id,
        kind: (e.kind as JournalProjectionKind) ?? "note",
        userId: e.userId,
        workType: e.subjectType,
        workId: e.subjectId,
        title: null,
        content: e.content,
        note: e.note,
        locator: (e.locationJson as Record<string, unknown> | null) ?? null,
        visibility: e.visibility as ContentVisibility,
        federateEnabled: e.federateEnabled,
        spoilerProtected: e.spoilerProtected,
        sourceType: e.sourceType,
        representationId: e.representationId,
        occurrenceId: e.occurrenceId,
        isEquivalentWork: eqKeySet.has(k),
        createdAt: e.createdAt.toISOString(),
        updatedAt: e.updatedAt.toISOString(),
      });
    }

    for (const b of bookmarks) {
      const k = `${b.subjectType}:${b.subjectId}`;
      items.push({
        id: b.id,
        kind: "bookmark",
        userId: b.userId,
        workType: b.subjectType,
        workId: b.subjectId,
        title: b.label,
        content: null,
        note: null,
        locator: (b.locatorJson as Record<string, unknown> | null) ?? null,
        visibility: b.visibility as ContentVisibility,
        federateEnabled: b.federateEnabled,
        spoilerProtected: b.spoilerProtected,
        sourceType: "feylore",
        representationId: b.representationId,
        occurrenceId: null,
        isEquivalentWork: eqKeySet.has(k),
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.createdAt.toISOString(),
      });
    }

    for (const a of annotations) {
      const k = `${a.subjectType}:${a.subjectId}`;
      items.push({
        id: a.id,
        kind: "annotation",
        userId: a.userId,
        workType: a.subjectType,
        workId: a.subjectId,
        title: null,
        content: a.highlightText,
        note: a.note,
        locator: (a.locatorJson as Record<string, unknown> | null) ?? null,
        visibility: a.visibility as ContentVisibility,
        federateEnabled: a.federateEnabled,
        spoilerProtected: a.spoilerProtected,
        sourceType: "feylore",
        representationId: a.representationId,
        occurrenceId: null,
        isEquivalentWork: eqKeySet.has(k),
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      });
    }

    for (const r of ratings) {
      const k = `${r.subjectType}:${r.subjectId}`;
      items.push({
        id: `rating:${r.subjectType}:${r.subjectId}`,
        kind: "rating",
        userId: r.userId,
        workType: r.subjectType,
        workId: r.subjectId,
        title: null,
        content: String(r.rating),
        note: null,
        locator: null,
        visibility: r.visibility as ContentVisibility,
        federateEnabled: r.federateEnabled,
        spoilerProtected: false,
        sourceType: "feylore",
        representationId: null,
        occurrenceId: null,
        isEquivalentWork: eqKeySet.has(k),
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      });
    }

    for (const rv of reviews) {
      const k = `${rv.workType}:${rv.workId}`;
      items.push({
        id: rv.id,
        kind: "review",
        userId: rv.userId,
        workType: rv.workType,
        workId: rv.workId,
        title: rv.title ?? rv.summary,
        content: rv.body,
        note: rv.summary,
        locator: null,
        visibility: rv.visibility as ContentVisibility,
        federateEnabled: rv.federateEnabled,
        spoilerProtected: rv.spoilerProtected,
        sourceType: "feylore",
        representationId: null,
        occurrenceId: rv.occurrenceId,
        isEquivalentWork: eqKeySet.has(k),
        createdAt: rv.createdAt.toISOString(),
        updatedAt: rv.updatedAt.toISOString(),
      });
    }

    items.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    void inArray;
    void isNull;
    return items;
  }

  /**
   * Unified personal Journal projection across all media domains and standalone entries.
   */
  async listPersonalJournal(
    userId: string,
    filters?: {
      kind?: JournalProjectionKind;
      workType?: string;
      workId?: string;
      sourceType?: string;
      visibility?: ContentVisibility;
      search?: string;
      limit?: number;
      offset?: number;
    },
  ): Promise<{
    items: JournalProjectionItem[];
    total: number;
    hasMore: boolean;
  }> {
    const limit = Math.min(100, Math.max(1, filters?.limit ?? 40));
    const offset = Math.max(0, filters?.offset ?? 0);
    const fetchCap = Math.min(500, limit + offset + 100);

    const [entries, bookmarks, annotations, ratings, reviews] =
      await Promise.all([
        !filters?.kind ||
        filters.kind === "note" ||
        filters.kind === "quote" ||
        filters.kind === "highlight"
          ? this.db
              .select()
              .from(schema.journalEntries)
              .where(eq(schema.journalEntries.userId, userId))
              .orderBy(desc(schema.journalEntries.createdAt))
              .limit(fetchCap)
          : Promise.resolve([]),
        !filters?.kind || filters.kind === "bookmark"
          ? this.db
              .select()
              .from(schema.userBookmarks)
              .where(eq(schema.userBookmarks.userId, userId))
              .orderBy(desc(schema.userBookmarks.createdAt))
              .limit(fetchCap)
          : Promise.resolve([]),
        !filters?.kind || filters.kind === "annotation"
          ? this.db
              .select()
              .from(schema.userAnnotations)
              .where(eq(schema.userAnnotations.userId, userId))
              .orderBy(desc(schema.userAnnotations.createdAt))
              .limit(fetchCap)
          : Promise.resolve([]),
        !filters?.kind || filters.kind === "rating"
          ? this.db
              .select()
              .from(schema.userRatings)
              .where(eq(schema.userRatings.userId, userId))
              .orderBy(desc(schema.userRatings.updatedAt))
              .limit(fetchCap)
          : Promise.resolve([]),
        !filters?.kind || filters.kind === "review"
          ? this.db
              .select()
              .from(schema.userReviews)
              .where(eq(schema.userReviews.userId, userId))
              .orderBy(desc(schema.userReviews.createdAt))
              .limit(fetchCap)
          : Promise.resolve([]),
      ]);

    const items: JournalProjectionItem[] = [];

    for (const e of entries) {
      items.push({
        id: e.id,
        kind: (e.kind as JournalProjectionKind) ?? "note",
        userId: e.userId,
        workType: e.subjectType,
        workId: e.subjectId,
        title: e.title ?? null,
        content: e.content,
        note: e.note,
        locator: (e.locationJson as Record<string, unknown> | null) ?? null,
        visibility: e.visibility as ContentVisibility,
        federateEnabled: e.federateEnabled,
        spoilerProtected: e.spoilerProtected,
        sourceType: e.sourceType,
        representationId: e.representationId,
        occurrenceId: e.occurrenceId,
        isEquivalentWork: false,
        workSnapshot: (e.workSnapshotJson as WorkSnapshot | null) ?? null,
        createdAt: e.createdAt.toISOString(),
        updatedAt: e.updatedAt.toISOString(),
      });
    }

    for (const b of bookmarks) {
      items.push({
        id: b.id,
        kind: "bookmark",
        userId: b.userId,
        workType: b.subjectType,
        workId: b.subjectId,
        title: b.label,
        content: null,
        note: null,
        locator: (b.locatorJson as Record<string, unknown> | null) ?? null,
        visibility: b.visibility as ContentVisibility,
        federateEnabled: b.federateEnabled,
        spoilerProtected: b.spoilerProtected,
        sourceType: "feylore",
        representationId: b.representationId,
        occurrenceId: b.occurrenceId,
        isEquivalentWork: false,
        workSnapshot: (b.workSnapshotJson as WorkSnapshot | null) ?? null,
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.createdAt.toISOString(),
      });
    }

    for (const a of annotations) {
      items.push({
        id: a.id,
        kind: "annotation",
        userId: a.userId,
        workType: a.subjectType,
        workId: a.subjectId,
        title: null,
        content: a.highlightText,
        note: a.note,
        locator: (a.locatorJson as Record<string, unknown> | null) ?? null,
        visibility: a.visibility as ContentVisibility,
        federateEnabled: a.federateEnabled,
        spoilerProtected: a.spoilerProtected,
        sourceType: "feylore",
        representationId: a.representationId,
        occurrenceId: a.occurrenceId,
        isEquivalentWork: false,
        workSnapshot: (a.workSnapshotJson as WorkSnapshot | null) ?? null,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      });
    }

    for (const r of ratings) {
      items.push({
        id: `${r.userId}:${r.subjectType}:${r.subjectId}`,
        kind: "rating",
        userId: r.userId,
        workType: r.subjectType,
        workId: r.subjectId,
        title: null,
        content: `${r.rating}`,
        note: null,
        locator: null,
        visibility: "app",
        federateEnabled: false,
        spoilerProtected: false,
        sourceType: "feylore",
        representationId: null,
        occurrenceId: null,
        isEquivalentWork: false,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      });
    }

    for (const rv of reviews) {
      items.push({
        id: rv.id,
        kind: "review",
        userId: rv.userId,
        workType: rv.workType,
        workId: rv.workId,
        title: rv.title ?? rv.summary,
        content: rv.body,
        note: rv.summary,
        locator: null,
        visibility: rv.visibility as ContentVisibility,
        federateEnabled: rv.federateEnabled,
        spoilerProtected: rv.spoilerProtected,
        sourceType: "feylore",
        representationId: null,
        occurrenceId: rv.occurrenceId,
        isEquivalentWork: false,
        workSnapshot: (rv.workSnapshotJson as WorkSnapshot | null) ?? null,
        createdAt: rv.createdAt.toISOString(),
        updatedAt: rv.updatedAt.toISOString(),
      });
    }

    const q = filters?.search?.trim().toLowerCase() ?? "";
    const filtered = items.filter((item) => {
      if (filters?.kind && item.kind !== filters.kind) return false;
      if (filters?.workType && item.workType !== filters.workType) return false;
      if (filters?.workId && item.workId !== filters.workId) return false;
      if (filters?.sourceType && item.sourceType !== filters.sourceType)
        return false;
      if (filters?.visibility && item.visibility !== filters.visibility)
        return false;
      if (q) {
        const hay = [
          item.title,
          item.content,
          item.note,
          item.workSnapshot?.title,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    const paged = filtered.slice(offset, offset + limit);
    return {
      items: paged,
      total: filtered.length,
      hasMore: offset + paged.length < filtered.length,
    };
  }
}
