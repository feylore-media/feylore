import { and, desc, eq, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError } from "../../../shared/errors.js";
import {
  normalizeCanonicalLocator,
  type CanonicalLocator,
  type MappingQuality,
} from "../../../shared/locator/index.js";
import type {
  ContentVisibility,
  WorkSnapshot,
} from "../../../shared/consumption.js";
import { generateId } from "../../security/crypto.js";
import type { ContentAudiencePolicyService } from "../audience/policy.js";

export interface UpsertUserReviewInput {
  workType: string;
  workId: string;
  occurrenceId?: string | null;
  status?: "draft" | "published";
  title?: string | null;
  summary?: string | null;
  body?: string | null;
  recommendation?: string | null;
  trajectory?: Array<{ progress: number; rating: number }> | null;
  visibility?: ContentVisibility;
  federateEnabled?: boolean;
  spoilerProtected?: boolean;
  spoilerBoundary?: CanonicalLocator | null;
  workSnapshot?: WorkSnapshot | null;
}

/**
 * Domain-neutral cross-media ReviewService backed by `user_reviews`.
 * Replaces the obsolete book-only `book_reviews` store.
 *
 * Ownership rule: any authenticated user with access to the Work may create
 * and manage their own review without needing library mutation permissions.
 */
export class UserReviewService {
  constructor(
    private readonly db: Database,
    private readonly audience: ContentAudiencePolicyService,
  ) {}

  async getOwnReview(userId: string, workType: string, workId: string) {
    return this.db.query.userReviews.findFirst({
      where: and(
        eq(schema.userReviews.userId, userId),
        eq(schema.userReviews.workType, workType),
        eq(schema.userReviews.workId, workId),
      ),
    });
  }

  async upsertReview(userId: string, input: UpsertUserReviewInput) {
    const existing = await this.getOwnReview(
      userId,
      input.workType,
      input.workId,
    );
    const now = new Date();
    const { visibility, federateEnabled } = this.audience.normalizeVisibility(
      input.visibility ?? (existing?.visibility as ContentVisibility) ?? "app",
      input.federateEnabled ?? existing?.federateEnabled ?? false,
    );
    const status =
      input.status ??
      (existing?.status as "draft" | "published") ??
      "published";
    const publishedAt =
      status === "published" ? (existing?.publishedAt ?? now) : null;
    const spoilerBoundary = input.spoilerBoundary
      ? normalizeCanonicalLocator(input.spoilerBoundary)
      : (existing?.spoilerBoundaryJson ?? null);

    if (existing) {
      const [updated] = await this.db
        .update(schema.userReviews)
        .set({
          occurrenceId:
            input.occurrenceId !== undefined
              ? input.occurrenceId
              : existing.occurrenceId,
          status,
          title: input.title !== undefined ? input.title : existing.title,
          summary:
            input.summary !== undefined ? input.summary : existing.summary,
          body: input.body !== undefined ? input.body : existing.body,
          recommendation:
            input.recommendation !== undefined
              ? input.recommendation
              : existing.recommendation,
          trajectoryJson:
            input.trajectory !== undefined
              ? input.trajectory
              : existing.trajectoryJson,
          visibility,
          federateEnabled,
          spoilerProtected: input.spoilerProtected ?? existing.spoilerProtected,
          spoilerBoundaryJson: spoilerBoundary as Record<
            string,
            unknown
          > | null,
          workSnapshotJson:
            (input.workSnapshot as unknown as Record<string, unknown>) ??
            existing.workSnapshotJson,
          publishedAt,
          updatedAt: now,
        })
        .where(eq(schema.userReviews.id, existing.id))
        .returning();
      return updated!;
    }

    const [created] = await this.db
      .insert(schema.userReviews)
      .values({
        id: generateId(),
        userId,
        workType: input.workType,
        workId: input.workId,
        occurrenceId: input.occurrenceId ?? null,
        status,
        title: input.title ?? null,
        summary: input.summary ?? null,
        body: input.body ?? null,
        recommendation: input.recommendation ?? null,
        trajectoryJson: input.trajectory ?? null,
        visibility,
        federateEnabled,
        spoilerProtected: Boolean(input.spoilerProtected),
        spoilerBoundaryJson: spoilerBoundary as Record<string, unknown> | null,
        workSnapshotJson:
          (input.workSnapshot as unknown as Record<string, unknown>) ?? null,
        publishedAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return created!;
  }

  async deleteReview(userId: string, reviewId: string) {
    const existing = await this.db.query.userReviews.findFirst({
      where: and(
        eq(schema.userReviews.id, reviewId),
        eq(schema.userReviews.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Review not found");
    await this.db
      .delete(schema.userReviews)
      .where(eq(schema.userReviews.id, reviewId));
    return { deletedId: reviewId };
  }

  /**
   * Reusable social projection query for eligible community reviews on a Work.
   * Respects 3-level visibility, bidirectional blocks, and prioritizes followed users.
   */
  async listCommunityReviewsForWork(
    viewerUserId: string,
    workType: string,
    workId: string,
    options?: { limit?: number; offset?: number; prioritizeFollowed?: boolean },
  ) {
    const rows = await this.db
      .select()
      .from(schema.userReviews)
      .where(
        and(
          eq(schema.userReviews.workType, workType),
          eq(schema.userReviews.workId, workId),
          eq(schema.userReviews.status, "published"),
          or(
            eq(schema.userReviews.userId, viewerUserId),
            eq(schema.userReviews.visibility, "app"),
            eq(schema.userReviews.visibility, "followers"),
          ),
        ),
      )
      .orderBy(desc(schema.userReviews.publishedAt))
      .limit(Math.min(200, (options?.limit ?? 50) * 2));

    const filtered = await this.audience.filterAndPrioritize(
      viewerUserId,
      rows.map((r) => ({
        ...r,
        visibility: r.visibility as ContentVisibility,
      })),
      { prioritizeFollowed: options?.prioritizeFollowed ?? true },
    );

    const start = Math.max(0, options?.offset ?? 0);
    const limit = Math.min(100, Math.max(1, options?.limit ?? 25));
    return filtered.slice(start, start + limit);
  }

  async listCommunityQuotesForWork(
    viewerUserId: string,
    workType: string,
    workId: string,
    options?: { limit?: number; offset?: number; prioritizeFollowed?: boolean },
  ) {
    const rows = await this.db
      .select({
        id: schema.journalEntries.id,
        userId: schema.journalEntries.userId,
        kind: schema.journalEntries.kind,
        content: schema.journalEntries.content,
        note: schema.journalEntries.note,
        visibility: schema.journalEntries.visibility,
        spoilerProtected: schema.journalEntries.spoilerProtected,
        createdAt: schema.journalEntries.createdAt,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
      })
      .from(schema.journalEntries)
      .innerJoin(
        schema.users,
        eq(schema.journalEntries.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.journalEntries.subjectType, workType),
          eq(schema.journalEntries.subjectId, workId),
          eq(schema.journalEntries.kind, "quote"),
          or(
            eq(schema.journalEntries.visibility, "app"),
            eq(schema.journalEntries.visibility, "followers"),
          ),
        ),
      )
      .orderBy(desc(schema.journalEntries.createdAt))
      .limit(Math.min(200, (options?.limit ?? 50) * 2));

    const filtered = await this.audience.filterAndPrioritize(
      viewerUserId,
      rows.map((r) => ({
        ...r,
        visibility: r.visibility as ContentVisibility,
      })),
      { prioritizeFollowed: options?.prioritizeFollowed ?? true },
    );

    const start = Math.max(0, options?.offset ?? 0);
    const limit = Math.min(100, Math.max(1, options?.limit ?? 25));
    return filtered.slice(start, start + limit);
  }
}

/**
 * Helper to record a point-specific user-confirmed equivalent locator on a
 * Journal entry without duplicating the entry itself.
 */
export async function confirmJournalEntryEquivalentLocator(
  db: Database,
  userId: string,
  input: {
    entryId: string;
    workType: string;
    workId: string;
    representationId: string | null;
    manifestationId?: string | null;
    locator: CanonicalLocator;
    mappingQuality?: MappingQuality;
    strategy?: string;
  },
) {
  const entry = await db.query.journalEntries.findFirst({
    where: and(
      eq(schema.journalEntries.id, input.entryId),
      eq(schema.journalEntries.userId, userId),
    ),
  });
  if (!entry) throw new NotFoundError("Journal entry not found");

  const norm = normalizeCanonicalLocator(input.locator);
  const now = new Date();
  const [row] = await db
    .insert(schema.journalEntryLocators)
    .values({
      id: generateId(),
      entryId: entry.id,
      workType: input.workType,
      workId: input.workId,
      manifestationId: input.manifestationId ?? null,
      representationId: input.representationId,
      locatorJson: norm as unknown as Record<string, unknown>,
      uriFragment: norm.locations.fragments?.[0] ?? null,
      mappingQuality: input.mappingQuality ?? "user_confirmed",
      conversionStrategy: input.strategy ?? "user_confirmed_point_anchor",
      sourceType: "feylore",
      confirmedByUserId: userId,
      confirmedAt: now,
      createdAt: now,
    })
    .returning();

  return row!;
}

/**
 * Delete any mention notifications/records for a journal entry when it is
 * privatized or deleted.
 */
export async function cleanupJournalMentions(db: Database, entryId: string) {
  await db
    .delete(schema.userMentions)
    .where(
      and(
        eq(schema.userMentions.sourceType, "journal"),
        eq(schema.userMentions.sourceId, entryId),
      ),
    );
}
