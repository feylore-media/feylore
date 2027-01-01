import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { SocialTargetSummary } from "../../../shared/social.js";

export interface SocialTargetRef {
  kind: string;
  id: string;
  workType?: string | null;
}

function targetKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

function normalizeTargetKind(kind: string, workType?: string | null): string {
  if (kind === "work" && workType) return workType;
  if (kind === "music_album") return "album";
  if (kind === "music_track") return "track";
  if (kind === "tv_show") return "show";
  if (kind === "club_read") return "buddy_read";
  if (kind === "music_playlist") return "playlist";
  return kind;
}

function artworkUrlIfAccessible(
  coverFileId: string | null | undefined,
  hasLibraryAccess: boolean,
): string | null {
  if (!coverFileId || !hasLibraryAccess) return null;
  return `/api/v1/files/${coverFileId}/content`;
}

export async function resolveSocialTargets(
  db: Database,
  viewerUserId: string,
  refs: SocialTargetRef[],
): Promise<Map<string, SocialTargetSummary>> {
  const result = new Map<string, SocialTargetSummary>();
  if (refs.length === 0) return result;

  const grouped = new Map<string, Set<string>>();
  for (const ref of refs) {
    if (!ref.id) continue;
    const norm = normalizeTargetKind(ref.kind, ref.workType);
    const set = grouped.get(norm) ?? new Set<string>();
    set.add(ref.id);
    grouped.set(norm, set);
  }

  const membershipSubjectIds = new Set<string>();
  const mediaIdCandidates: string[] = [];
  for (const [kind, ids] of grouped.entries()) {
    if (
      [
        "book",
        "comic",
        "audiobook",
        "album",
        "movie",
        "show",
        "podcast",
      ].includes(kind)
    ) {
      for (const id of ids) mediaIdCandidates.push(id);
    }
  }

  if (mediaIdCandidates.length > 0) {
    const memberships = await db
      .select({
        targetType: schema.libraryMemberships.targetType,
        targetId: schema.libraryMemberships.targetId,
      })
      .from(schema.libraryMemberships)
      .where(
        and(
          eq(schema.libraryMemberships.userId, viewerUserId),
          inArray(schema.libraryMemberships.targetId, mediaIdCandidates),
        ),
      );
    for (const m of memberships) {
      membershipSubjectIds.add(`${m.targetType}:${m.targetId}`);
    }
  }

  const bookIds = Array.from(grouped.get("book") ?? []);
  if (bookIds.length > 0) {
    const [bookRows, authorRows] = await Promise.all([
      db
        .select({
          id: schema.books.id,
          title: schema.books.title,
          slug: schema.books.slug,
          coverFileId: schema.books.coverFileId,
        })
        .from(schema.books)
        .where(inArray(schema.books.id, bookIds)),
      db
        .select({
          bookId: schema.bookAuthors.bookId,
          name: schema.bookAuthors.name,
        })
        .from(schema.bookAuthors)
        .where(inArray(schema.bookAuthors.bookId, bookIds)),
    ]);
    const authorsByBook = new Map<string, string[]>();
    for (const a of authorRows) {
      const list = authorsByBook.get(a.bookId) ?? [];
      list.push(a.name);
      authorsByBook.set(a.bookId, list);
    }
    for (const b of bookRows) {
      const authors = authorsByBook.get(b.id) ?? [];
      const hasAccess = membershipSubjectIds.has(`book:${b.id}`);
      result.set(targetKey("book", b.id), {
        title: b.title,
        subtitle: authors.length > 0 ? authors.join(", ") : "Book",
        artworkUrl: artworkUrlIfAccessible(b.coverFileId, hasAccess),
        href: `/books/${b.slug}`,
      });
    }
  }

  const comicIds = Array.from(grouped.get("comic") ?? []);
  if (comicIds.length > 0) {
    const rows = await db
      .select({
        id: schema.comics.id,
        title: schema.comics.title,
        slug: schema.comics.slug,
        coverFileId: schema.comics.coverFileId,
      })
      .from(schema.comics)
      .where(inArray(schema.comics.id, comicIds));
    for (const c of rows) {
      result.set(targetKey("comic", c.id), {
        title: c.title,
        subtitle: "Comic",
        artworkUrl: artworkUrlIfAccessible(
          c.coverFileId,
          membershipSubjectIds.has(`comic:${c.id}`),
        ),
        href: `/comics/${c.slug}`,
      });
    }
  }

  const audiobookIds = Array.from(grouped.get("audiobook") ?? []);
  if (audiobookIds.length > 0) {
    const rows = await db
      .select({
        id: schema.audiobooks.id,
        title: schema.audiobooks.title,
        slug: schema.audiobooks.slug,
        coverFileId: schema.audiobooks.coverFileId,
      })
      .from(schema.audiobooks)
      .where(inArray(schema.audiobooks.id, audiobookIds));
    for (const a of rows) {
      result.set(targetKey("audiobook", a.id), {
        title: a.title,
        subtitle: "Audiobook",
        artworkUrl: artworkUrlIfAccessible(
          a.coverFileId,
          membershipSubjectIds.has(`audiobook:${a.id}`),
        ),
        href: `/audiobooks/${a.slug}`,
      });
    }
  }

  const podcastIds = Array.from(grouped.get("podcast") ?? []);
  if (podcastIds.length > 0) {
    const rows = await db
      .select({
        id: schema.podcastShows.id,
        title: schema.podcastShows.title,
        slug: schema.podcastShows.slug,
        author: schema.podcastShows.author,
        coverFileId: schema.podcastShows.coverFileId,
        localOwnerId: schema.podcastShows.localOwnerId,
      })
      .from(schema.podcastShows)
      .where(inArray(schema.podcastShows.id, podcastIds));
    for (const p of rows) {
      if (p.localOwnerId && p.localOwnerId !== viewerUserId) continue;
      result.set(targetKey("podcast", p.id), {
        title: p.title,
        subtitle: p.author ?? "Podcast",
        artworkUrl: artworkUrlIfAccessible(
          p.coverFileId,
          membershipSubjectIds.has(`podcast:${p.id}`),
        ),
        href: `/podcasts/${p.slug}`,
      });
    }
  }

  const albumIds = Array.from(grouped.get("album") ?? []);
  if (albumIds.length > 0) {
    const [albumRows, artistRows] = await Promise.all([
      db
        .select({
          id: schema.albums.id,
          title: schema.albums.title,
          slug: schema.albums.slug,
          coverFileId: schema.albums.coverFileId,
        })
        .from(schema.albums)
        .where(inArray(schema.albums.id, albumIds)),
      db
        .select({
          albumId: schema.albumArtists.albumId,
          name: schema.musicArtists.name,
        })
        .from(schema.albumArtists)
        .innerJoin(
          schema.musicArtists,
          eq(schema.albumArtists.artistId, schema.musicArtists.id),
        )
        .where(inArray(schema.albumArtists.albumId, albumIds)),
    ]);
    const artistsByAlbum = new Map<string, string[]>();
    for (const ar of artistRows) {
      const list = artistsByAlbum.get(ar.albumId) ?? [];
      list.push(ar.name);
      artistsByAlbum.set(ar.albumId, list);
    }
    for (const al of albumRows) {
      const artists = artistsByAlbum.get(al.id) ?? [];
      result.set(targetKey("album", al.id), {
        title: al.title,
        subtitle: artists.length > 0 ? artists.join(", ") : "Album",
        artworkUrl: artworkUrlIfAccessible(
          al.coverFileId,
          membershipSubjectIds.has(`album:${al.id}`),
        ),
        href: `/music/albums/${al.slug}`,
      });
    }
  }

  const movieIds = Array.from(grouped.get("movie") ?? []);
  if (movieIds.length > 0) {
    const rows = await db
      .select({
        id: schema.movies.id,
        title: schema.movies.title,
        slug: schema.movies.slug,
        releaseDate: schema.movies.releaseDate,
        coverFileId: schema.movies.coverFileId,
      })
      .from(schema.movies)
      .where(inArray(schema.movies.id, movieIds));
    for (const m of rows) {
      const year = m.releaseDate?.slice(0, 4);
      result.set(targetKey("movie", m.id), {
        title: m.title,
        subtitle: year ? `Movie · ${year}` : "Movie",
        artworkUrl: artworkUrlIfAccessible(
          m.coverFileId,
          membershipSubjectIds.has(`movie:${m.id}`),
        ),
        href: `/movies/${m.slug}`,
      });
    }
  }

  const showIds = Array.from(grouped.get("show") ?? []);
  if (showIds.length > 0) {
    const rows = await db
      .select({
        id: schema.tvShows.id,
        title: schema.tvShows.title,
        slug: schema.tvShows.slug,
        premiereDate: schema.tvShows.premiereDate,
        coverFileId: schema.tvShows.coverFileId,
      })
      .from(schema.tvShows)
      .where(inArray(schema.tvShows.id, showIds));
    for (const s of rows) {
      const year = s.premiereDate?.slice(0, 4);
      result.set(targetKey("show", s.id), {
        title: s.title,
        subtitle: year ? `TV Series · ${year}` : "TV Series",
        artworkUrl: artworkUrlIfAccessible(
          s.coverFileId,
          membershipSubjectIds.has(`show:${s.id}`),
        ),
        href: `/tv/${s.slug}`,
      });
    }
  }

  const personIds = Array.from(grouped.get("person") ?? []);
  if (personIds.length > 0) {
    const rows = await db
      .select({
        id: schema.people.id,
        name: schema.people.name,
        slug: schema.people.slug,
      })
      .from(schema.people)
      .where(inArray(schema.people.id, personIds));
    for (const p of rows) {
      result.set(targetKey("person", p.id), {
        title: p.name,
        subtitle: "Creator",
        artworkUrl: null,
        href: `/people/${p.slug}`,
      });
    }
  }

  const shelfIds = [
    ...Array.from(grouped.get("shelf") ?? []),
    ...Array.from(grouped.get("universe") ?? []),
  ];
  if (shelfIds.length > 0) {
    const rows = await db
      .select({
        id: schema.shelves.id,
        name: schema.shelves.name,
        kind: schema.shelves.kind,
        visibility: schema.shelves.visibility,
        ownerUserId: schema.shelves.ownerUserId,
      })
      .from(schema.shelves)
      .where(inArray(schema.shelves.id, shelfIds));
    for (const s of rows) {
      if (s.visibility === "private" && s.ownerUserId !== viewerUserId)
        continue;
      const isUniverse = s.kind === "universe";
      const summary: SocialTargetSummary = {
        title: s.name,
        subtitle: isUniverse ? "Universe" : "Shelf",
        artworkUrl: null,
        href: isUniverse ? `/universes/${s.id}` : `/shelves/${s.id}`,
      };
      result.set(targetKey(isUniverse ? "universe" : "shelf", s.id), summary);
    }
  }

  const clubIds = Array.from(grouped.get("club") ?? []);
  if (clubIds.length > 0) {
    const rows = await db
      .select({
        id: schema.clubs.id,
        name: schema.clubs.name,
        context: schema.clubs.context,
      })
      .from(schema.clubs)
      .where(inArray(schema.clubs.id, clubIds));
    for (const c of rows) {
      result.set(targetKey("club", c.id), {
        title: c.name,
        subtitle: `${c.context} club`,
        artworkUrl: null,
        href: `/clubs/${c.id}`,
      });
    }
  }

  const buddyReadIds = Array.from(grouped.get("buddy_read") ?? []);
  if (buddyReadIds.length > 0) {
    const rows = await db
      .select({
        id: schema.clubReads.id,
        clubId: schema.clubs.id,
        clubName: schema.clubs.name,
        workTitle: schema.clubReads.workSubjectType,
        snapshot: schema.clubReads.candidateSnapshot,
      })
      .from(schema.clubReads)
      .innerJoin(schema.clubs, eq(schema.clubReads.clubId, schema.clubs.id))
      .where(inArray(schema.clubReads.id, buddyReadIds));
    for (const r of rows) {
      const snapTitle = r.snapshot?.title;
      result.set(targetKey("buddy_read", r.id), {
        title: snapTitle ? `${snapTitle} · ${r.clubName}` : r.clubName,
        subtitle: "Buddy read",
        artworkUrl: null,
        href: `/clubs/${r.clubId}`,
      });
    }
  }

  const convIds = Array.from(grouped.get("conversation") ?? []);
  if (convIds.length > 0) {
    const rows = await db
      .select({
        id: schema.conversations.id,
        title: schema.conversations.title,
        kind: schema.conversations.kind,
      })
      .from(schema.conversations)
      .where(inArray(schema.conversations.id, convIds));
    for (const c of rows) {
      result.set(targetKey("conversation", c.id), {
        title:
          c.title ??
          (c.kind === "group" ? "Group conversation" : "Direct conversation"),
        subtitle: "Conversation",
        artworkUrl: null,
        href: `/social/messages/${c.id}`,
      });
    }
  }

  return result;
}

export function lookupResolvedTarget(
  map: Map<string, SocialTargetSummary>,
  kind: string,
  id: string | null | undefined,
  workType?: string | null,
): SocialTargetSummary | null {
  if (!id) return null;
  const norm = normalizeTargetKind(kind, workType);
  return map.get(targetKey(norm, id)) ?? null;
}
