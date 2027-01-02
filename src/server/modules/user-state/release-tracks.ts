import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";

export const RELEASE_TRACK_SUBJECT_TYPES = [
  "person",
  "book_series",
  "audiobook_series",
  "comic_series",
  "tv_show",
  "music_artist",
  "podcast_show",
  "work",
  "universe",
  "shelf",
  "live_tv_channel",
  "feylore_channel",
  "club",
] as const;

export type ReleaseTrackSubjectType =
  (typeof RELEASE_TRACK_SUBJECT_TYPES)[number];

export interface FollowPreferences {
  tracked: boolean;
  mediaDomains: string[] | null;
  roleCategories: string[] | null;
  releaseTypes: string[] | null;
  filtersJson: Record<string, unknown> | null;
  showInCalendar: boolean;
  showInUpcoming: boolean;
  notifyReleases: boolean;
  notifyEvents: boolean;
  defaultReminderOffsetMinutes: number | null;
}

export interface FollowedSubjectEntry extends FollowPreferences {
  id: string;
  subjectType: ReleaseTrackSubjectType;
  subjectId: string;
  title: string;
  href: string;
  createdAt: string;
}

/**
 * Independent user-scoped release tracking & content following service.
 * Strictly separate from user_favorites — favoriting never auto-subscribes.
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
  ): Promise<FollowPreferences> {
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
        releaseTypes: null,
        filtersJson: null,
        showInCalendar: true,
        showInUpcoming: true,
        notifyReleases: true,
        notifyEvents: false,
        defaultReminderOffsetMinutes: null,
      };
    }
    return {
      tracked: true,
      mediaDomains: row.mediaDomains ?? null,
      roleCategories: row.roleCategories ?? null,
      releaseTypes: row.releaseTypes ?? null,
      filtersJson: (row.filtersJson as Record<string, unknown> | null) ?? null,
      showInCalendar: row.showInCalendar,
      showInUpcoming: row.showInUpcoming,
      notifyReleases: row.notifyReleases,
      notifyEvents: row.notifyEvents,
      defaultReminderOffsetMinutes: row.defaultReminderOffsetMinutes ?? null,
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
      releaseTypes?: string[] | null;
      filtersJson?: Record<string, unknown> | null;
      showInCalendar?: boolean;
      showInUpcoming?: boolean;
      notifyReleases?: boolean;
      notifyEvents?: boolean;
      defaultReminderOffsetMinutes?: number | null;
    },
  ): Promise<FollowPreferences> {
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
        releaseTypes: prefs.releaseTypes ?? null,
        filtersJson: prefs.filtersJson ?? null,
        showInCalendar: prefs.showInCalendar ?? true,
        showInUpcoming: prefs.showInUpcoming ?? true,
        notifyReleases: prefs.notifyReleases ?? true,
        notifyEvents: prefs.notifyEvents ?? false,
        defaultReminderOffsetMinutes:
          prefs.defaultReminderOffsetMinutes ?? null,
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
          ...(prefs.releaseTypes !== undefined
            ? { releaseTypes: prefs.releaseTypes }
            : {}),
          ...(prefs.filtersJson !== undefined
            ? { filtersJson: prefs.filtersJson }
            : {}),
          ...(prefs.showInCalendar !== undefined
            ? { showInCalendar: prefs.showInCalendar }
            : {}),
          ...(prefs.showInUpcoming !== undefined
            ? { showInUpcoming: prefs.showInUpcoming }
            : {}),
          ...(prefs.notifyReleases !== undefined
            ? { notifyReleases: prefs.notifyReleases }
            : {}),
          ...(prefs.notifyEvents !== undefined
            ? { notifyEvents: prefs.notifyEvents }
            : {}),
          ...(prefs.defaultReminderOffsetMinutes !== undefined
            ? {
                defaultReminderOffsetMinutes:
                  prefs.defaultReminderOffsetMinutes,
              }
            : {}),
        })
        .where(eq(schema.userReleaseTracks.id, existing.id));
    }

    return this.getFollowPreferences(userId, subjectType, subjectId);
  }

  async listAllForUser(userId: string): Promise<FollowedSubjectEntry[]> {
    const rows = await this.db
      .select()
      .from(schema.userReleaseTracks)
      .where(eq(schema.userReleaseTracks.userId, userId))
      .orderBy(desc(schema.userReleaseTracks.createdAt));

    if (rows.length === 0) return [];

    const byType = new Map<string, string[]>();
    for (const r of rows) {
      const arr = byType.get(r.subjectType) ?? [];
      arr.push(r.subjectId);
      byType.set(r.subjectType, arr);
    }

    const meta = new Map<string, { title: string; href: string }>();

    const personIds = byType.get("person") ?? [];
    if (personIds.length) {
      const list = await this.db
        .select({
          id: schema.people.id,
          name: schema.people.name,
          slug: schema.people.slug,
        })
        .from(schema.people)
        .where(inArray(schema.people.id, personIds));
      for (const p of list) {
        meta.set(`person:${p.id}`, {
          title: p.name,
          href: `/people/${p.slug}`,
        });
      }
    }

    const bookSeriesIds = byType.get("book_series") ?? [];
    if (bookSeriesIds.length) {
      const list = await this.db
        .select({
          id: schema.bookSeries.id,
          name: schema.bookSeries.name,
        })
        .from(schema.bookSeries)
        .where(inArray(schema.bookSeries.id, bookSeriesIds));
      for (const s of list) {
        meta.set(`book_series:${s.id}`, {
          title: s.name,
          href: `/books?series=${encodeURIComponent(s.id)}`,
        });
      }
    }

    const comicSeriesIds = byType.get("comic_series") ?? [];
    if (comicSeriesIds.length) {
      const list = await this.db
        .select({
          id: schema.comicSeries.id,
          title: schema.comicSeries.title,
          slug: schema.comicSeries.slug,
        })
        .from(schema.comicSeries)
        .where(inArray(schema.comicSeries.id, comicSeriesIds));
      for (const s of list) {
        meta.set(`comic_series:${s.id}`, {
          title: s.title,
          href: `/comics/series/${s.slug}`,
        });
      }
    }

    const tvIds = byType.get("tv_show") ?? [];
    if (tvIds.length) {
      const list = await this.db
        .select({
          id: schema.tvShows.id,
          title: schema.tvShows.title,
          slug: schema.tvShows.slug,
        })
        .from(schema.tvShows)
        .where(inArray(schema.tvShows.id, tvIds));
      for (const s of list) {
        meta.set(`tv_show:${s.id}`, {
          title: s.title,
          href: `/tv/shows/${s.slug}`,
        });
      }
    }

    const artistIds = byType.get("music_artist") ?? [];
    if (artistIds.length) {
      const list = await this.db
        .select({
          id: schema.musicArtists.id,
          name: schema.musicArtists.name,
          slug: schema.musicArtists.slug,
        })
        .from(schema.musicArtists)
        .where(inArray(schema.musicArtists.id, artistIds));
      for (const a of list) {
        meta.set(`music_artist:${a.id}`, {
          title: a.name,
          href: `/music/artists/${a.slug}`,
        });
      }
    }

    const podcastIds = byType.get("podcast_show") ?? [];
    if (podcastIds.length) {
      const list = await this.db
        .select({
          id: schema.podcastShows.id,
          title: schema.podcastShows.title,
          slug: schema.podcastShows.slug,
        })
        .from(schema.podcastShows)
        .where(inArray(schema.podcastShows.id, podcastIds));
      for (const p of list) {
        meta.set(`podcast_show:${p.id}`, {
          title: p.title,
          href: `/podcasts/${p.slug}`,
        });
      }
    }

    return rows.map((r) => {
      const resolved = meta.get(`${r.subjectType}:${r.subjectId}`);
      return {
        id: r.id,
        tracked: true,
        subjectType: r.subjectType as ReleaseTrackSubjectType,
        subjectId: r.subjectId,
        title: resolved?.title ?? r.subjectId,
        href: resolved?.href ?? "/calendar/following",
        mediaDomains: r.mediaDomains ?? null,
        roleCategories: r.roleCategories ?? null,
        releaseTypes: r.releaseTypes ?? null,
        filtersJson: (r.filtersJson as Record<string, unknown> | null) ?? null,
        showInCalendar: r.showInCalendar,
        showInUpcoming: r.showInUpcoming,
        notifyReleases: r.notifyReleases,
        notifyEvents: r.notifyEvents,
        defaultReminderOffsetMinutes: r.defaultReminderOffsetMinutes ?? null,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }
}
