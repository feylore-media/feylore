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
  subtitle: string | null;
  href: string;
  artworkFileId: string | null;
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

    const meta = new Map<
      string,
      {
        title: string;
        subtitle: string | null;
        href: string;
        artworkFileId: string | null;
      }
    >();

    const personIds = byType.get("person") ?? [];
    if (personIds.length) {
      const list = await this.db
        .select({
          id: schema.people.id,
          name: schema.people.name,
          slug: schema.people.slug,
          photoFileId: schema.people.photoFileId,
        })
        .from(schema.people)
        .where(inArray(schema.people.id, personIds));
      for (const p of list) {
        meta.set(`person:${p.id}`, {
          title: p.name,
          subtitle: null,
          href: `/people/${p.slug}`,
          artworkFileId: p.photoFileId ?? null,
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
          subtitle: null,
          href: `/books?series=${encodeURIComponent(s.id)}`,
          artworkFileId: null,
        });
      }
    }

    const audiobookSeriesIds = byType.get("audiobook_series") ?? [];
    if (audiobookSeriesIds.length) {
      const list = await this.db
        .select({
          id: schema.audiobookSeries.id,
          name: schema.audiobookSeries.name,
        })
        .from(schema.audiobookSeries)
        .where(inArray(schema.audiobookSeries.id, audiobookSeriesIds));
      for (const s of list) {
        meta.set(`audiobook_series:${s.id}`, {
          title: s.name,
          subtitle: null,
          href: `/audiobooks?series=${encodeURIComponent(s.id)}`,
          artworkFileId: null,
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
          coverFileId: schema.comicSeries.coverFileId,
        })
        .from(schema.comicSeries)
        .where(inArray(schema.comicSeries.id, comicSeriesIds));
      for (const s of list) {
        meta.set(`comic_series:${s.id}`, {
          title: s.title,
          subtitle: null,
          href: `/comics/series/${s.slug}`,
          artworkFileId: s.coverFileId ?? null,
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
          coverFileId: schema.tvShows.coverFileId,
        })
        .from(schema.tvShows)
        .where(inArray(schema.tvShows.id, tvIds));
      for (const s of list) {
        meta.set(`tv_show:${s.id}`, {
          title: s.title,
          subtitle: null,
          href: `/tv/shows/${s.slug}`,
          artworkFileId: s.coverFileId ?? null,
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
          coverFileId: schema.musicArtists.coverFileId,
        })
        .from(schema.musicArtists)
        .where(inArray(schema.musicArtists.id, artistIds));
      for (const a of list) {
        meta.set(`music_artist:${a.id}`, {
          title: a.name,
          subtitle: null,
          href: `/music/artists/${a.slug}`,
          artworkFileId: a.coverFileId ?? null,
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
          coverFileId: schema.podcastShows.coverFileId,
        })
        .from(schema.podcastShows)
        .where(inArray(schema.podcastShows.id, podcastIds));
      for (const p of list) {
        meta.set(`podcast_show:${p.id}`, {
          title: p.title,
          subtitle: null,
          href: `/podcasts/${p.slug}`,
          artworkFileId: p.coverFileId ?? null,
        });
      }
    }

    const workRefs = byType.get("work") ?? [];
    if (workRefs.length) {
      const byDomain = new Map<string, string[]>();
      for (const ref of workRefs) {
        const idx = ref.indexOf(":");
        if (idx <= 0) continue;
        const domain = ref.slice(0, idx);
        const wid = ref.slice(idx + 1);
        const arr = byDomain.get(domain) ?? [];
        arr.push(wid);
        byDomain.set(domain, arr);
      }
      const bookIds = byDomain.get("book") ?? [];
      if (bookIds.length) {
        const list = await this.db
          .select({
            id: schema.books.id,
            title: schema.books.title,
            slug: schema.books.slug,
            coverFileId: schema.books.coverFileId,
          })
          .from(schema.books)
          .where(inArray(schema.books.id, bookIds));
        for (const b of list) {
          meta.set(`work:book:${b.id}`, {
            title: b.title,
            subtitle: "Book",
            href: `/books/${b.slug}`,
            artworkFileId: b.coverFileId ?? null,
          });
        }
      }
      const audiobookIds = byDomain.get("audiobook") ?? [];
      if (audiobookIds.length) {
        const list = await this.db
          .select({
            id: schema.audiobooks.id,
            title: schema.audiobooks.title,
            slug: schema.audiobooks.slug,
            coverFileId: schema.audiobooks.coverFileId,
          })
          .from(schema.audiobooks)
          .where(inArray(schema.audiobooks.id, audiobookIds));
        for (const a of list) {
          meta.set(`work:audiobook:${a.id}`, {
            title: a.title,
            subtitle: "Audiobook",
            href: `/audiobooks/${a.slug}`,
            artworkFileId: a.coverFileId ?? null,
          });
        }
      }
      const comicIds = byDomain.get("comic") ?? [];
      if (comicIds.length) {
        const list = await this.db
          .select({
            id: schema.comics.id,
            title: schema.comics.title,
            slug: schema.comics.slug,
            coverFileId: schema.comics.coverFileId,
          })
          .from(schema.comics)
          .where(inArray(schema.comics.id, comicIds));
        for (const c of list) {
          meta.set(`work:comic:${c.id}`, {
            title: c.title,
            subtitle: "Comic",
            href: `/comics/${c.slug}`,
            artworkFileId: c.coverFileId ?? null,
          });
        }
      }
      const movieIds = byDomain.get("movie") ?? [];
      if (movieIds.length) {
        const list = await this.db
          .select({
            id: schema.movies.id,
            title: schema.movies.title,
            slug: schema.movies.slug,
            coverFileId: schema.movies.coverFileId,
          })
          .from(schema.movies)
          .where(inArray(schema.movies.id, movieIds));
        for (const m of list) {
          meta.set(`work:movie:${m.id}`, {
            title: m.title,
            subtitle: "Movie",
            href: `/movies/${m.slug}`,
            artworkFileId: m.coverFileId ?? null,
          });
        }
      }
    }

    const universeIds = byType.get("universe") ?? [];
    if (universeIds.length) {
      const list = await this.db
        .select({
          id: schema.shelves.id,
          name: schema.shelves.name,
        })
        .from(schema.shelves)
        .where(inArray(schema.shelves.id, universeIds));
      for (const u of list) {
        meta.set(`universe:${u.id}`, {
          title: u.name,
          subtitle: "Universe",
          href: `/universes/${u.id}`,
          artworkFileId: null,
        });
      }
    }

    const shelfIds = byType.get("shelf") ?? [];
    if (shelfIds.length) {
      const list = await this.db
        .select({ id: schema.shelves.id, name: schema.shelves.name })
        .from(schema.shelves)
        .where(inArray(schema.shelves.id, shelfIds));
      for (const s of list) {
        meta.set(`shelf:${s.id}`, {
          title: s.name,
          subtitle: null,
          href: `/shelves/${s.id}`,
          artworkFileId: null,
        });
      }
    }

    const liveTvIds = byType.get("live_tv_channel") ?? [];
    if (liveTvIds.length) {
      const list = await this.db
        .select({
          id: schema.liveTvChannels.id,
          name: schema.liveTvChannels.name,
        })
        .from(schema.liveTvChannels)
        .where(inArray(schema.liveTvChannels.id, liveTvIds));
      for (const ch of list) {
        meta.set(`live_tv_channel:${ch.id}`, {
          title: ch.name,
          subtitle: null,
          href: "/channels",
          artworkFileId: null,
        });
      }
    }

    const clubIds = byType.get("club") ?? [];
    if (clubIds.length) {
      const list = await this.db
        .select({ id: schema.clubs.id, name: schema.clubs.name })
        .from(schema.clubs)
        .where(inArray(schema.clubs.id, clubIds));
      for (const cl of list) {
        meta.set(`club:${cl.id}`, {
          title: cl.name,
          subtitle: null,
          href: `/clubs/${cl.id}`,
          artworkFileId: null,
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
        subtitle: resolved?.subtitle ?? null,
        href: resolved?.href ?? "/calendar/following",
        artworkFileId: resolved?.artworkFileId ?? null,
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
