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

  async getFollowPreferences(
    userId: string,
    subjectType: ReleaseTrackSubjectType,
    subjectId: string,
  ): Promise<{
    tracked: boolean;
    mediaDomains: string[] | null;
    roleCategories: string[] | null;
    showInCalendar: boolean;
    notifyReleases: boolean;
    notifyEvents: boolean;
  }> {
    const row = await this.db.query.userReleaseTracks.findFirst({
      where: and(
        eq(schema.userReleaseTracks.userId, userId),
        eq(schema.userReleaseTracks.subjectType, subjectType),
        eq(schema.userReleaseTracks.subjectId, subjectId),
      ),
    });
    if (!row) {
      return {
        tracked: false,
        mediaDomains: null,
        roleCategories: null,
        showInCalendar: true,
        notifyReleases: true,
        notifyEvents: false,
      };
    }
    return {
      tracked: true,
      mediaDomains: row.mediaDomains ?? null,
      roleCategories: row.roleCategories ?? null,
      showInCalendar: row.showInCalendar,
      notifyReleases: row.notifyReleases,
      notifyEvents: row.notifyEvents,
    };
  }

  async updateFollowPreferences(
    userId: string,
    subjectType: ReleaseTrackSubjectType,
    subjectId: string,
    prefs: {
      tracked?: boolean;
      mediaDomains?: string[] | null;
      roleCategories?: string[] | null;
      showInCalendar?: boolean;
      notifyReleases?: boolean;
      notifyEvents?: boolean;
    },
  ) {
    if (prefs.tracked === false) {
      await this.setTracked(userId, subjectType, subjectId, false);
      return this.getFollowPreferences(userId, subjectType, subjectId);
    }

    const existing = await this.db.query.userReleaseTracks.findFirst({
      where: and(
        eq(schema.userReleaseTracks.userId, userId),
        eq(schema.userReleaseTracks.subjectType, subjectType),
        eq(schema.userReleaseTracks.subjectId, subjectId),
      ),
    });

    if (!existing) {
      await this.db.insert(schema.userReleaseTracks).values({
        id: generateId(),
        userId,
        subjectType,
        subjectId,
        mediaDomains: prefs.mediaDomains ?? null,
        roleCategories: prefs.roleCategories ?? null,
        showInCalendar: prefs.showInCalendar ?? true,
        notifyReleases: prefs.notifyReleases ?? true,
        notifyEvents: prefs.notifyEvents ?? false,
      });
    } else {
      await this.db
        .update(schema.userReleaseTracks)
        .set({
          ...(prefs.mediaDomains !== undefined
            ? { mediaDomains: prefs.mediaDomains }
            : {}),
          ...(prefs.roleCategories !== undefined
            ? { roleCategories: prefs.roleCategories }
            : {}),
          ...(prefs.showInCalendar !== undefined
            ? { showInCalendar: prefs.showInCalendar }
            : {}),
          ...(prefs.notifyReleases !== undefined
            ? { notifyReleases: prefs.notifyReleases }
            : {}),
          ...(prefs.notifyEvents !== undefined
            ? { notifyEvents: prefs.notifyEvents }
            : {}),
        })
        .where(eq(schema.userReleaseTracks.id, existing.id));
    }

    return this.getFollowPreferences(userId, subjectType, subjectId);
  }
}
