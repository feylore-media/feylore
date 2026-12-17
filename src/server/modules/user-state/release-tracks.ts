import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";

export type ReleaseTrackSubjectType =
  "person" | "book_series" | "audiobook_series";

/**
 * Independent user-scoped release tracking service for canonical People and Series.
 * Strictly separate from favorites: favoriting never auto-subscribes to release tracking.
 * Designed as the V1 persistence foundation for V2 Calendar release discovery & deduplication.
 */
export class ReleaseTrackService {
  constructor(private readonly db: Database) {}

  async setTracked(
    userId: string,
    subjectType: ReleaseTrackSubjectType,
    subjectId: string,
    tracked: boolean,
  ): Promise<boolean> {
    if (tracked) {
      await this.db
        .insert(schema.userReleaseTracks)
        .values({
          id: generateId(),
          userId,
          subjectType,
          subjectId,
        })
        .onConflictDoNothing();
      return true;
    }

    await this.db
      .delete(schema.userReleaseTracks)
      .where(
        and(
          eq(schema.userReleaseTracks.userId, userId),
          eq(schema.userReleaseTracks.subjectType, subjectType),
          eq(schema.userReleaseTracks.subjectId, subjectId),
        ),
      );
    return false;
  }

  async isTracked(
    userId: string,
    subjectType: ReleaseTrackSubjectType,
    subjectId: string,
  ): Promise<boolean> {
    const row = await this.db.query.userReleaseTracks.findFirst({
      where: and(
        eq(schema.userReleaseTracks.userId, userId),
        eq(schema.userReleaseTracks.subjectType, subjectType),
        eq(schema.userReleaseTracks.subjectId, subjectId),
      ),
      columns: { id: true },
    });
    return row != null;
  }

  async listTrackedIds(
    userId: string,
    subjectType: ReleaseTrackSubjectType,
    subjectIds?: string[],
  ): Promise<Set<string>> {
    if (subjectIds && subjectIds.length === 0) return new Set();
    const rows = await this.db
      .select({ subjectId: schema.userReleaseTracks.subjectId })
      .from(schema.userReleaseTracks)
      .where(
        subjectIds
          ? and(
              eq(schema.userReleaseTracks.userId, userId),
              eq(schema.userReleaseTracks.subjectType, subjectType),
              inArray(schema.userReleaseTracks.subjectId, subjectIds),
            )
          : and(
              eq(schema.userReleaseTracks.userId, userId),
              eq(schema.userReleaseTracks.subjectType, subjectType),
            ),
      );
    return new Set(rows.map((r) => r.subjectId));
  }
}
