import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { ProfileService } from "../users/profile-service.js";
import type { ProfilePlatformService } from "./service.js";
import type { GoalService } from "../goals/service.js";
import type { AchievementService } from "../achievements/service.js";
import type { SocialRelationshipService } from "../social/relationships.js";
import type { FederationPolicyService } from "../federation/policy.js";
import type { ContentAudiencePolicyService } from "../audience/policy.js";
import type { AuthUser } from "../authorization/service.js";
import type { ContentVisibility } from "../../../shared/consumption.js";
import type {
  ProfileAchievementView,
  ProfileArtifactView,
  ProfileCardView,
  ProfileMediaItemView,
  ProfileMediaPreferencesView,
  ProfileObsessionView,
  ProfileSharedInterestsView,
  ViewerProfileView,
} from "../../../shared/profile-platform.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import { truncateProfileCardBio } from "../../../shared/user-identity.js";
import { NotFoundError } from "../../../shared/errors.js";

import type { LibraryMembershipService } from "../library-membership/service.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import {
  canAccessAudience,
  getOwnerDisclosureSettings,
  isSubjectDisclosedToViewer,
  type DisclosureDeps,
  type OwnerDisclosureSettings,
} from "./disclosure.js";

interface ViewDeps {
  db: Database;
  profiles: ProfileService;
  platform: ProfilePlatformService;
  goals: GoalService;
  achievements: AchievementService;
  libraryMembership?: LibraryMembershipService;
  systemSettings?: SystemSettingsService;
  socialRelationships?: SocialRelationshipService;
  federationPolicy?: FederationPolicyService;
  audiencePolicy?: ContentAudiencePolicyService;
}

function workHref(domain: string, slug: string): string {
  switch (domain) {
    case "book":
      return `/books/${slug}`;
    case "comic":
      return `/comics/${slug}`;
    case "audiobook":
      return `/audiobooks/${slug}`;
    case "podcast":
      return `/podcasts/${slug}`;
    case "movie":
      return `/movies/${slug}`;
    case "album":
      return `/music/albums/${slug}`;
    case "show":
      return `/tv/shows/${slug}`;
    default:
      return `/${domain}/${slug}`;
  }
}

async function resolveWorkTarget(
  db: Database,
  rawTargetId: string,
): Promise<{
  title: string;
  href: string | null;
  subtitle: string | null;
  coverFileId: string | null;
} | null> {
  // Accepted forms: "book:<id|slug>", "audiobook:..", "movie:..", "album:..",
  // "show:..", "track:..", or a bare 6-char id tried across domains.
  const colon = rawTargetId.indexOf(":");
  const domain = colon > 0 ? rawTargetId.slice(0, colon) : null;
  const ref = colon > 0 ? rawTargetId.slice(colon + 1) : rawTargetId;

  async function findBook() {
    const row =
      (await db.query.books.findFirst({ where: eq(schema.books.id, ref) })) ??
      (await db.query.books.findFirst({ where: eq(schema.books.slug, ref) }));
    return row
      ? {
          title: row.title,
          href: workHref("book", row.slug),
          subtitle: "Book",
          coverFileId: row.coverFileId ?? null,
        }
      : null;
  }
  async function findAudiobook() {
    const row =
      (await db.query.audiobooks.findFirst({
        where: eq(schema.audiobooks.id, ref),
      })) ??
      (await db.query.audiobooks.findFirst({
        where: eq(schema.audiobooks.slug, ref),
      }));
    return row
      ? {
          title: row.title,
          href: workHref("audiobook", row.slug),
          subtitle: "Audiobook",
          coverFileId: row.coverFileId ?? null,
        }
      : null;
  }
  async function findMovie() {
    const row =
      (await db.query.movies.findFirst({ where: eq(schema.movies.id, ref) })) ??
      (await db.query.movies.findFirst({ where: eq(schema.movies.slug, ref) }));
    return row
      ? {
          title: row.title,
          href: workHref("movie", row.slug),
          subtitle: "Movie",
          coverFileId: row.coverFileId ?? null,
        }
      : null;
  }

  if (!domain) {
    return (await findBook()) ?? (await findAudiobook()) ?? (await findMovie());
  }
  switch (domain) {
    case "book":
      return findBook();
    case "comic": {
      const row =
        (await db.query.comics.findFirst({
          where: eq(schema.comics.id, ref),
        })) ??
        (await db.query.comics.findFirst({
          where: eq(schema.comics.slug, ref),
        }));
      return row
        ? {
            title: row.title,
            href: workHref("comic", row.slug),
            subtitle: "Comic",
            coverFileId: row.coverFileId ?? null,
          }
        : null;
    }
    case "audiobook":
      return findAudiobook();
    case "podcast": {
      const row =
        (await db.query.podcastShows.findFirst({
          where: eq(schema.podcastShows.id, ref),
        })) ??
        (await db.query.podcastShows.findFirst({
          where: eq(schema.podcastShows.slug, ref),
        }));
      return row
        ? {
            title: row.title,
            href: workHref("podcast", row.slug),
            subtitle: "Podcast",
            coverFileId: row.coverFileId ?? null,
          }
        : null;
    }
    case "movie":
      return findMovie();
    case "album": {
      const row =
        (await db.query.albums.findFirst({
          where: eq(schema.albums.id, ref),
        })) ??
        (await db.query.albums.findFirst({
          where: eq(schema.albums.slug, ref),
        }));
      return row
        ? {
            title: row.title,
            href: workHref("album", row.slug),
            subtitle: "Album",
            coverFileId: row.coverFileId ?? null,
          }
        : null;
    }
    case "show": {
      const row =
        (await db.query.tvShows.findFirst({
          where: eq(schema.tvShows.id, ref),
        })) ??
        (await db.query.tvShows.findFirst({
          where: eq(schema.tvShows.slug, ref),
        }));
      return row
        ? {
            title: row.title,
            href: workHref("show", row.slug),
            subtitle: "TV",
            coverFileId: row.coverFileId ?? null,
          }
        : null;
    }
    case "track": {
      const row = await db.query.musicTracks.findFirst({
        where: eq(schema.musicTracks.id, ref),
      });
      return row
        ? { title: row.title, href: null, subtitle: "Track", coverFileId: null }
        : null;
    }
    case "episode": {
      const row = await db.query.tvEpisodes.findFirst({
        where: eq(schema.tvEpisodes.id, ref),
      });
      return row
        ? {
            title: row.title,
            href: null,
            subtitle: "Episode",
            coverFileId: null,
          }
        : null;
    }
    default:
      return (
        (await findBook()) ?? (await findAudiobook()) ?? (await findMovie())
      );
  }
}

async function resolvePersonTarget(
  db: Database,
  targetId: string,
): Promise<{
  title: string;
  href: string | null;
  subtitle: string | null;
  photoFileId: string | null;
} | null> {
  const row =
    (await db.query.people.findFirst({
      where: eq(schema.people.id, targetId),
    })) ??
    (await db.query.people.findFirst({
      where: eq(schema.people.slug, targetId),
    }));
  if (!row) return null;
  return {
    title: row.name,
    href: `/people/${row.slug}`,
    subtitle: "Person",
    photoFileId: row.photoFileId ?? null,
  };
}

async function resolveSeriesTarget(
  db: Database,
  targetId: string,
): Promise<{
  title: string;
  href: string | null;
  subtitle: string | null;
} | null> {
  const series =
    (await db.query.bookSeries.findFirst({
      where: eq(schema.bookSeries.id, targetId),
    })) ?? null;
  if (series) return { title: series.name, href: null, subtitle: "Series" };
  const audioSeries = await db.query.audiobookSeries.findFirst({
    where: eq(schema.audiobookSeries.id, targetId),
  });
  if (audioSeries)
    return { title: audioSeries.name, href: null, subtitle: "Series" };
  return null;
}

async function resolveShelfTarget(
  db: Database,
  viewerId: string,
  ownerId: string,
  targetId: string,
): Promise<{
  title: string;
  href: string | null;
  subtitle: string | null;
  restricted: boolean;
} | null> {
  const shelf = await db.query.shelves.findFirst({
    where: eq(schema.shelves.id, targetId),
  });
  if (!shelf) return null;
  const isOwner =
    shelf.ownerUserId === viewerId || shelf.ownerUserId === ownerId;
  // Underlying permissions win: private shelves visible only to owner;
  // shared/collaborative visible to authenticated viewers.
  if (shelf.visibility === "private" && shelf.ownerUserId !== viewerId) {
    return {
      title: "Private shelf",
      href: null,
      subtitle: "Shelf",
      restricted: true,
    };
  }
  void isOwner;
  return {
    title: shelf.name,
    href: `/shelves/${shelf.id}`,
    subtitle: "Shelf",
    restricted: false,
  };
}

async function resolveClubTarget(
  db: Database,
  viewerId: string,
  targetId: string,
): Promise<{
  title: string;
  href: string | null;
  subtitle: string | null;
  restricted: boolean;
} | null> {
  const club = await db.query.clubs.findFirst({
    where: eq(schema.clubs.id, targetId),
  });
  if (!club) return null;
  if (club.visibility === "private") {
    const membership = await db.query.clubMembers.findFirst({
      where: and(
        eq(schema.clubMembers.clubId, club.id),
        eq(schema.clubMembers.userId, viewerId),
      ),
    });
    if (!membership) {
      return {
        title: "Private club",
        href: null,
        subtitle: "Club",
        restricted: true,
      };
    }
  }
  return {
    title: club.name,
    href: `/clubs/${club.id}`,
    subtitle: "Club",
    restricted: false,
  };
}

export async function resolveObsessionView(
  db: Database,
  viewerId: string,
  ownerId: string,
  row: typeof schema.profileObsessions.$inferSelect,
  disclosureDeps: DisclosureDeps = {},
): Promise<ProfileObsessionView> {
  const base = {
    id: row.id,
    targetType: row.targetType as ProfileObsessionView["targetType"],
    targetId: row.targetId,
    note: row.note,
    sortOrder: row.sortOrder,
  };
  try {
    if (row.targetType === "person") {
      const resolved = await resolvePersonTarget(db, row.targetId);
      if (!resolved) throw new Error("missing");
      const { photoFileId, ...rest } = resolved;
      return {
        ...base,
        ...rest,
        coverFileId: photoFileId,
        imageKind: "portrait" as const,
        restricted: false,
      };
    }
    if (row.targetType === "series") {
      const resolved = await resolveSeriesTarget(db, row.targetId);
      if (!resolved) throw new Error("missing");
      return {
        ...base,
        ...resolved,
        coverFileId: null,
        imageKind: "none" as const,
        restricted: false,
      };
    }
    if (row.targetType === "shelf") {
      const resolved = await resolveShelfTarget(
        db,
        viewerId,
        ownerId,
        row.targetId,
      );
      if (!resolved) throw new Error("missing");
      return {
        ...base,
        ...resolved,
        coverFileId: null,
        imageKind: "none" as const,
      };
    }
    if (row.targetType === "club") {
      const resolved = await resolveClubTarget(db, viewerId, row.targetId);
      if (!resolved) throw new Error("missing");
      return {
        ...base,
        ...resolved,
        coverFileId: null,
        imageKind: "none" as const,
      };
    }
    // default: work (also supports bare ids across media domains)
    const resolved = await resolveWorkTarget(db, row.targetId);
    if (!resolved) throw new Error("missing");
    if (viewerId !== ownerId) {
      const colon = row.targetId.indexOf(":");
      const domain = colon > 0 ? row.targetId.slice(0, colon) : "book";
      const ref = colon > 0 ? row.targetId.slice(colon + 1) : row.targetId;
      let workId = ref;
      if (domain === "book") {
        const b =
          (await db.query.books.findFirst({
            where: eq(schema.books.id, ref),
            columns: { id: true },
          })) ??
          (await db.query.books.findFirst({
            where: eq(schema.books.slug, ref),
            columns: { id: true },
          }));
        if (b) workId = b.id;
      }
      const allowed = await isSubjectDisclosedToViewer(
        db,
        viewerId,
        ownerId,
        domain,
        workId,
        disclosureDeps,
      );
      if (!allowed) throw new Error("restricted");
    }
    return {
      ...base,
      ...resolved,
      imageKind: "cover" as const,
      restricted: false,
    };
  } catch {
    return {
      ...base,
      title: "Unavailable",
      href: null,
      subtitle: null,
      restricted: true,
      coverFileId: null,
      imageKind: "none" as const,
    };
  }
}

async function resolveFavoriteItems(
  db: Database,
  viewerId: string,
  ownerId: string,
  limit: number,
  disclosureDeps: DisclosureDeps,
): Promise<
  Array<{
    subjectType: string;
    subjectId: string;
    title: string;
    href: string | null;
    coverFileId: string | null;
  }>
> {
  const rows = await db
    .select()
    .from(schema.userFavorites)
    .where(eq(schema.userFavorites.userId, ownerId))
    .orderBy(desc(schema.userFavorites.createdAt))
    .limit(Math.min(Math.max(limit, 1), 12));
  const items: Array<{
    subjectType: string;
    subjectId: string;
    title: string;
    href: string | null;
    coverFileId: string | null;
  }> = [];
  for (const fav of rows) {
    const allowed = await isSubjectDisclosedToViewer(
      db,
      viewerId,
      ownerId,
      fav.subjectType,
      fav.subjectId,
      disclosureDeps,
    );
    if (!allowed) continue;
    const resolved = await resolveShelfSubject(
      db,
      fav.subjectType,
      fav.subjectId,
    );
    if (resolved) {
      items.push({
        subjectType: fav.subjectType,
        subjectId: fav.subjectId,
        title: resolved.title,
        href: resolved.href,
        coverFileId: resolved.coverFileId,
      });
    } else {
      items.push({
        subjectType: fav.subjectType,
        subjectId: fav.subjectId,
        title: fav.subjectId,
        href: null,
        coverFileId: null,
      });
    }
  }
  return items;
}

async function resolveRecentFiveStar(
  db: Database,
  deps: { profiles: ProfileService } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  limit: number,
  disclosure: OwnerDisclosureSettings,
  sharedClubCache: Map<string, boolean>,
) {
  const canSee = await canAccessAudience(
    deps.profiles,
    ownerId,
    viewerId,
    disclosure.ratingsVisibility,
    sharedClubCache,
    db,
  );
  if (!canSee) return [];
  const rows = await db
    .select()
    .from(schema.userRatings)
    .where(eq(schema.userRatings.userId, ownerId))
    .orderBy(desc(schema.userRatings.createdAt))
    .limit(50);
  // userRatings.rating is 1-10 scale; treat >=9 as five-star equivalent.
  const top = rows.filter((r) => r.rating >= 9);
  const items: Array<{
    subjectType: string;
    subjectId: string;
    title: string;
    href: string | null;
    rating: number;
    coverFileId: string | null;
  }> = [];
  const maxItems = Math.min(Math.max(limit, 1), 10);
  for (const rating of top) {
    if (items.length >= maxItems) break;
    const allowed = await isSubjectDisclosedToViewer(
      db,
      viewerId,
      ownerId,
      rating.subjectType,
      rating.subjectId,
      deps,
    );
    if (!allowed) continue;
    const resolved = await resolveShelfSubject(
      db,
      rating.subjectType,
      rating.subjectId,
    );
    if (resolved) {
      items.push({
        subjectType: rating.subjectType,
        subjectId: rating.subjectId,
        title: resolved.title,
        href: resolved.href,
        rating: rating.rating,
        coverFileId: resolved.coverFileId,
      });
    } else {
      items.push({
        subjectType: rating.subjectType,
        subjectId: rating.subjectId,
        title: rating.subjectId,
        href: null,
        rating: rating.rating,
        coverFileId: null,
      });
    }
  }
  return items;
}

async function resolveCurrentlyReading(
  db: Database,
  deps: { profiles: ProfileService } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  limit: number,
  disclosure: OwnerDisclosureSettings,
  sharedClubCache: Map<string, boolean>,
) {
  const canSee = await canAccessAudience(
    deps.profiles,
    ownerId,
    viewerId,
    disclosure.historyVisibility,
    sharedClubCache,
    db,
  );
  if (!canSee) return [];
  const rows = await db
    .select()
    .from(schema.representationProgress)
    .where(eq(schema.representationProgress.userId, ownerId))
    .orderBy(desc(schema.representationProgress.updatedAt))
    .limit(Math.min(Math.max(limit, 1), 10));
  const items: Array<{
    workType: string;
    workId: string;
    title: string;
    href: string | null;
    coverFileId: string | null;
    progressPercent: number | null;
  }> = [];
  for (const row of rows) {
    const allowed = await isSubjectDisclosedToViewer(
      db,
      viewerId,
      ownerId,
      row.workType,
      row.workId,
      deps,
    );
    if (!allowed) continue;
    const resolved = await resolveShelfSubject(db, row.workType, row.workId);
    if (resolved) {
      items.push({
        workType: row.workType,
        workId: row.workId,
        title: resolved.title,
        href: resolved.href,
        coverFileId: resolved.coverFileId,
        progressPercent: locatorProgressPercent(row.locatorJson),
      });
    }
  }
  return items;
}

async function resolveCurrentlyConsumingByTypes(
  db: Database,
  deps: { profiles: ProfileService } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  limit: number,
  disclosure: OwnerDisclosureSettings,
  sharedClubCache: Map<string, boolean>,
  workTypes: readonly string[],
) {
  const canSee = await canAccessAudience(
    deps.profiles,
    ownerId,
    viewerId,
    disclosure.historyVisibility,
    sharedClubCache,
    db,
  );
  if (!canSee) return [];
  const rows = await db
    .select()
    .from(schema.representationProgress)
    .where(
      and(
        eq(schema.representationProgress.userId, ownerId),
        inArray(schema.representationProgress.workType, [...workTypes]),
      ),
    )
    .orderBy(desc(schema.representationProgress.updatedAt))
    .limit(Math.min(Math.max(limit, 1), 10));
  const items: Array<{
    workType: string;
    workId: string;
    title: string;
    href: string | null;
    coverFileId: string | null;
    progressPercent: number | null;
  }> = [];
  for (const row of rows) {
    const allowed = await isSubjectDisclosedToViewer(
      db,
      viewerId,
      ownerId,
      row.workType,
      row.workId,
      deps,
    );
    if (!allowed) continue;
    const resolved = await resolveShelfSubject(db, row.workType, row.workId);
    if (resolved) {
      items.push({
        workType: row.workType,
        workId: row.workId,
        title: resolved.title,
        href: resolved.href,
        coverFileId: resolved.coverFileId,
        progressPercent: locatorProgressPercent(row.locatorJson),
      });
    }
  }
  return items;
}

/** Extract 0-100 progress from a reading locator, if it exposes progression. */
function locatorProgressPercent(locator: unknown): number | null {
  if (typeof locator !== "object" || locator === null) return null;
  const record = locator as Record<string, unknown>;
  const raw = record.totalProgression ?? record.progression;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (raw < 0 || raw > 1) return null;
  return Math.round(raw * 100);
}

async function resolveShelfPreview(
  db: Database,
  viewerId: string,
  ownerId: string,
  config: Record<string, unknown>,
  disclosureDeps: DisclosureDeps = {},
) {
  const shelfId = typeof config.shelfId === "string" ? config.shelfId : null;
  let shelf = null as null | typeof schema.shelves.$inferSelect;
  if (shelfId) {
    shelf =
      (await db.query.shelves.findFirst({
        where: eq(schema.shelves.id, shelfId),
      })) ?? null;
  } else {
    const owned = await db
      .select()
      .from(schema.shelves)
      .where(eq(schema.shelves.ownerUserId, ownerId))
      .orderBy(desc(schema.shelves.updatedAt))
      .limit(10);
    shelf =
      owned.find(
        (s) => s.visibility !== "private" || s.ownerUserId === viewerId,
      ) ?? null;
  }
  if (!shelf) return { shelf: null, items: [], restricted: true as const };
  if (shelf.visibility === "private" && shelf.ownerUserId !== viewerId) {
    return {
      shelf: { id: shelf.id, name: "Private shelf" },
      items: [],
      restricted: true as const,
    };
  }
  const rows = await db
    .select()
    .from(schema.shelfItems)
    .where(eq(schema.shelfItems.shelfId, shelf.id))
    .orderBy(asc(schema.shelfItems.sortOrder))
    .limit(6);
  const items: Array<{
    subjectType: string;
    subjectId: string;
    title: string;
    href: string | null;
    coverFileId: string | null;
  }> = [];
  for (const row of rows) {
    const allowed = await isSubjectDisclosedToViewer(
      db,
      viewerId,
      ownerId,
      row.subjectType,
      row.subjectId,
      disclosureDeps,
    );
    if (!allowed) continue;
    const resolved = await resolveShelfSubject(
      db,
      row.subjectType,
      row.subjectId,
    );
    items.push({
      subjectType: row.subjectType,
      subjectId: row.subjectId,
      title: resolved?.title ?? row.subjectId,
      href: resolved?.href ?? null,
      coverFileId: resolved?.coverFileId ?? null,
    });
  }
  return {
    shelf: { id: shelf.id, name: shelf.name, visibility: shelf.visibility },
    items,
    restricted: false as const,
  };
}

/** Best-effort title/art resolution for a shelf item subject. */
async function resolveShelfSubject(
  db: Database,
  subjectType: string,
  subjectId: string,
): Promise<{
  title: string;
  href: string | null;
  coverFileId: string | null;
} | null> {
  try {
    if (subjectType === "book") {
      const row = await db.query.books.findFirst({
        where: eq(schema.books.id, subjectId),
      });
      if (row)
        return {
          title: row.title,
          href: workHref("book", row.slug),
          coverFileId: row.coverFileId ?? null,
        };
    } else if (subjectType === "comic") {
      const row = await db.query.comics.findFirst({
        where: eq(schema.comics.id, subjectId),
      });
      if (row)
        return {
          title: row.title,
          href: workHref("comic", row.slug),
          coverFileId: row.coverFileId ?? null,
        };
    } else if (subjectType === "audiobook") {
      const row = await db.query.audiobooks.findFirst({
        where: eq(schema.audiobooks.id, subjectId),
      });
      if (row)
        return {
          title: row.title,
          href: workHref("audiobook", row.slug),
          coverFileId: row.coverFileId ?? null,
        };
    } else if (subjectType === "podcast") {
      const row = await db.query.podcastShows.findFirst({
        where: eq(schema.podcastShows.id, subjectId),
      });
      if (row)
        return {
          title: row.title,
          href: workHref("podcast", row.slug),
          coverFileId: row.coverFileId ?? null,
        };
    } else if (subjectType === "movie") {
      const row = await db.query.movies.findFirst({
        where: eq(schema.movies.id, subjectId),
      });
      if (row)
        return {
          title: row.title,
          href: workHref("movie", row.slug),
          coverFileId: row.coverFileId ?? null,
        };
    } else if (subjectType === "album") {
      const row = await db.query.albums.findFirst({
        where: eq(schema.albums.id, subjectId),
      });
      if (row)
        return {
          title: row.title,
          href: workHref("album", row.slug),
          coverFileId: row.coverFileId ?? null,
        };
    } else if (subjectType === "show") {
      const row = await db.query.tvShows.findFirst({
        where: eq(schema.tvShows.id, subjectId),
      });
      if (row)
        return {
          title: row.title,
          href: workHref("show", row.slug),
          coverFileId: row.coverFileId ?? null,
        };
    } else if (subjectType === "person") {
      const row = await db.query.people.findFirst({
        where: eq(schema.people.id, subjectId),
      });
      if (row)
        return {
          title: row.name,
          href: `/people/${row.slug}`,
          coverFileId: row.photoFileId ?? null,
        };
    }
  } catch {
    return null;
  }
  return null;
}

async function resolveClubArtifact(
  db: Database,
  viewerId: string,
  ownerId: string,
  config: Record<string, unknown>,
) {
  const clubId = typeof config.clubId === "string" ? config.clubId : null;
  if (clubId) {
    const club = await db.query.clubs.findFirst({
      where: eq(schema.clubs.id, clubId),
    });
    if (!club) return { clubs: [] };
    if (club.visibility === "private") {
      const membership = await db.query.clubMembers.findFirst({
        where: and(
          eq(schema.clubMembers.clubId, club.id),
          eq(schema.clubMembers.userId, viewerId),
        ),
      });
      if (!membership && viewerId !== ownerId)
        return { clubs: [], restricted: true };
    }
    return {
      clubs: [{ id: club.id, name: club.name, visibility: club.visibility }],
    };
  }
  const memberships = await db
    .select({ club: schema.clubs })
    .from(schema.clubMembers)
    .innerJoin(schema.clubs, eq(schema.clubs.id, schema.clubMembers.clubId))
    .where(eq(schema.clubMembers.userId, ownerId))
    .limit(6);
  const visible = memberships
    .map((m) => m.club)
    .filter((club) => {
      if (club.visibility === "private") {
        // Only reveal private clubs to members/viewer sharing membership.
        // Checked asynchronously below; keep optimistic and filter in loop.
        return true;
      }
      return true;
    });
  const result: Array<{ id: string; name: string; visibility: string }> = [];
  for (const club of visible.slice(0, 4)) {
    if (club.visibility === "private") {
      const membership = await db.query.clubMembers.findFirst({
        where: and(
          eq(schema.clubMembers.clubId, club.id),
          eq(schema.clubMembers.userId, viewerId),
        ),
      });
      if (!membership && viewerId !== ownerId) continue;
    }
    result.push({ id: club.id, name: club.name, visibility: club.visibility });
  }
  return { clubs: result };
}

async function resolveRecentActivity(
  db: Database,
  deps: { profiles: ProfileService } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  limit: number,
  disclosure: OwnerDisclosureSettings,
  sharedClubCache: Map<string, boolean>,
) {
  const isOwner = viewerId === ownerId;
  const audienceAllowed = await canAccessAudience(
    deps.profiles,
    ownerId,
    viewerId,
    disclosure.activityVisibility,
    sharedClubCache,
    db,
  );
  if (!audienceAllowed) return [];
  const rows = await db
    .select()
    .from(schema.activityEvents)
    .where(eq(schema.activityEvents.actorUserId, ownerId))
    .orderBy(desc(schema.activityEvents.createdAt))
    .limit(20);
  const filtered = [];
  for (const event of rows) {
    if (!isOwner) {
      if (event.visibility === "private") continue;
      if (
        event.visibility === "friends" &&
        !(await canAccessAudience(
          deps.profiles,
          ownerId,
          viewerId,
          "followers",
          sharedClubCache,
          db,
        ))
      ) {
        continue;
      }
      if (event.subjectType && event.subjectId) {
        const subjectOk = await isSubjectDisclosedToViewer(
          db,
          viewerId,
          ownerId,
          event.subjectType,
          event.subjectId,
          deps,
        );
        if (!subjectOk) continue;
      }
    }
    filtered.push(event);
  }
  const sliced = filtered.slice(0, Math.min(Math.max(limit, 1), 8));
  const subjects = await resolveActivitySubjects(
    db,
    viewerId,
    ownerId,
    sliced,
    deps,
  );
  return sliced.map((e, index) => ({
    id: e.id,
    type: e.type,
    subjectType: e.subjectType,
    subjectId: e.subjectId,
    subjectTitle: subjects[index]?.title ?? null,
    subjectHref: subjects[index]?.href ?? null,
    createdAt: e.createdAt.toISOString(),
  }));
}

async function resolveActivitySubjects(
  db: Database,
  viewerId: string,
  ownerId: string,
  events: Array<{ subjectType: string | null; subjectId: string | null }>,
  disclosureDeps: DisclosureDeps,
): Promise<Array<{ title: string | null; href: string | null }>> {
  const out: Array<{ title: string | null; href: string | null }> = [];
  for (const event of events) {
    if (!event.subjectType || !event.subjectId) {
      out.push({ title: null, href: null });
      continue;
    }
    try {
      const allowed = await isSubjectDisclosedToViewer(
        db,
        viewerId,
        ownerId,
        event.subjectType,
        event.subjectId,
        disclosureDeps,
      );
      if (!allowed) {
        out.push({ title: null, href: null });
        continue;
      }
      const resolved = await resolveShelfSubject(
        db,
        event.subjectType,
        event.subjectId,
      );
      if (resolved) {
        out.push({ title: resolved.title, href: resolved.href });
        continue;
      }
      if (event.subjectType === "shelf") {
        const shelf = await db.query.shelves.findFirst({
          where: eq(schema.shelves.id, event.subjectId),
        });
        if (
          shelf &&
          (shelf.visibility !== "private" || shelf.ownerUserId === viewerId)
        ) {
          out.push({ title: shelf.name, href: `/shelves/${shelf.id}` });
          continue;
        }
      }
      if (event.subjectType === "club") {
        const club = await db.query.clubs.findFirst({
          where: eq(schema.clubs.id, event.subjectId),
        });
        if (club) {
          out.push({ title: club.name, href: `/clubs/${club.id}` });
          continue;
        }
      }
    } catch {
      // fall through to unknown subject
    }
    out.push({ title: null, href: null });
  }
  return out;
}

async function resolveStats(
  db: Database,
  deps: { profiles: ProfileService } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  disclosure: OwnerDisclosureSettings,
  sharedClubCache: Map<string, boolean>,
) {
  const isOwner = viewerId === ownerId;
  const canSeeStats = await canAccessAudience(
    deps.profiles,
    ownerId,
    viewerId,
    disclosure.statsVisibility,
    sharedClubCache,
    db,
  );
  if (!canSeeStats) {
    return null;
  }
  const canSeeRatings = await canAccessAudience(
    deps.profiles,
    ownerId,
    viewerId,
    disclosure.ratingsVisibility,
    sharedClubCache,
    db,
  );
  const canSeeHistory = await canAccessAudience(
    deps.profiles,
    ownerId,
    viewerId,
    disclosure.historyVisibility,
    sharedClubCache,
    db,
  );
  const [favorites, ratings, shelves, obsessions, occCounts, sessionTotals] =
    await Promise.all([
      db
        .select()
        .from(schema.userFavorites)
        .where(eq(schema.userFavorites.userId, ownerId))
        .limit(1000),
      canSeeRatings
        ? db
            .select()
            .from(schema.userRatings)
            .where(eq(schema.userRatings.userId, ownerId))
            .limit(1000)
        : Promise.resolve([]),
      db
        .select()
        .from(schema.shelves)
        .where(eq(schema.shelves.ownerUserId, ownerId))
        .limit(100),
      db
        .select()
        .from(schema.profileObsessions)
        .where(eq(schema.profileObsessions.userId, ownerId))
        .limit(10),
      canSeeHistory
        ? db
            .select({
              count: sql<number>`count(*)::int`,
            })
            .from(schema.consumptionOccurrences)
            .where(
              and(
                eq(schema.consumptionOccurrences.userId, ownerId),
                eq(schema.consumptionOccurrences.status, "completed"),
                isNull(schema.consumptionOccurrences.dismissedAt),
              ),
            )
        : Promise.resolve([{ count: 0 }]),
      canSeeHistory
        ? db
            .select({
              totalSeconds: sql<number>`coalesce(sum(${schema.consumptionSessions.activeDurationSeconds}), 0)::int`,
            })
            .from(schema.consumptionSessions)
            .where(
              isOwner
                ? and(
                    eq(schema.consumptionSessions.userId, ownerId),
                    isNull(schema.consumptionSessions.dismissedAt),
                    isNull(schema.consumptionSessions.mergedIntoSessionId),
                  )
                : and(
                    eq(schema.consumptionSessions.userId, ownerId),
                    isNull(schema.consumptionSessions.dismissedAt),
                    isNull(schema.consumptionSessions.mergedIntoSessionId),
                    sql`${schema.consumptionSessions.visibility} != 'private'`,
                  ),
            )
        : Promise.resolve([{ totalSeconds: 0 }]),
    ]);
  const visibleShelves = isOwner
    ? shelves
    : shelves.filter((s) => s.visibility !== "private");
  const completedCount = occCounts[0]?.count ?? 0;
  const totalMinutes = Math.round((sessionTotals[0]?.totalSeconds ?? 0) / 60);
  return {
    favorites: favorites.length,
    ratings: ratings.length,
    shelves: visibleShelves.length,
    obsessions: obsessions.length,
    completed: completedCount,
    totalMinutes,
  };
}

async function resolveJournalHighlights(
  db: Database,
  deps: {
    profiles: ProfileService;
    audiencePolicy?: ContentAudiencePolicyService;
  } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  limit: number,
) {
  const isOwner = viewerId === ownerId;
  const rows = await db
    .select()
    .from(schema.journalEntries)
    .where(
      and(
        eq(schema.journalEntries.userId, ownerId),
        inArray(schema.journalEntries.kind, ["quote", "highlight", "note"]),
      ),
    )
    .orderBy(desc(schema.journalEntries.createdAt))
    .limit(30);

  const candidates = rows.map((r) => ({
    ...r,
    visibility: r.visibility as ContentVisibility,
  }));

  const permitted = isOwner
    ? candidates
    : deps.audiencePolicy
      ? await deps.audiencePolicy.filterAndPrioritize(viewerId, candidates)
      : candidates.filter((c) => c.visibility === "app");

  const maxItems = Math.min(Math.max(limit, 1), 6);
  const items: Array<{
    id: string;
    kind: string;
    content: string;
    note: string | null;
    workTitle: string | null;
    workHref: string | null;
    createdAt: string;
  }> = [];

  for (const entry of permitted) {
    if (items.length >= maxItems) break;
    let workTitle: string | null = null;
    let workHrefUrl: string | null = null;
    if (entry.subjectType && entry.subjectId) {
      const allowed = await isSubjectDisclosedToViewer(
        db,
        viewerId,
        ownerId,
        entry.subjectType,
        entry.subjectId,
        deps,
      );
      if (!allowed) continue;
      const resolved = await resolveShelfSubject(
        db,
        entry.subjectType,
        entry.subjectId,
      );
      if (resolved) {
        workTitle = resolved.title;
        workHrefUrl = resolved.href;
      }
    }
    items.push({
      id: entry.id,
      kind: entry.kind,
      content: entry.content,
      note: entry.note ?? null,
      workTitle,
      workHref: workHrefUrl,
      createdAt: entry.createdAt.toISOString(),
    });
  }
  return items;
}

async function resolveFavoriteQuote(
  db: Database,
  deps: {
    profiles: ProfileService;
    audiencePolicy?: ContentAudiencePolicyService;
  } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  config: Record<string, unknown>,
) {
  const journalEntryId =
    typeof config.journalEntryId === "string" && config.journalEntryId.trim()
      ? config.journalEntryId.trim()
      : null;
  if (journalEntryId) {
    const entry = await db.query.journalEntries.findFirst({
      where: and(
        eq(schema.journalEntries.id, journalEntryId),
        eq(schema.journalEntries.userId, ownerId),
      ),
    });
    if (entry) {
      const canSee =
        viewerId === ownerId ||
        (deps.audiencePolicy
          ? await deps.audiencePolicy.canViewRecord({
              viewerUserId: viewerId,
              ownerUserId: ownerId,
              visibility: entry.visibility as ContentVisibility,
            })
          : entry.visibility === "app");
      if (canSee) {
        let sourceTitle: string | null =
          typeof config.source === "string" ? config.source : null;
        if (!sourceTitle && entry.subjectType && entry.subjectId) {
          const allowed = await isSubjectDisclosedToViewer(
            db,
            viewerId,
            ownerId,
            entry.subjectType,
            entry.subjectId,
            deps,
          );
          if (allowed) {
            const resolved = await resolveShelfSubject(
              db,
              entry.subjectType,
              entry.subjectId,
            );
            sourceTitle = resolved?.title ?? null;
          }
        }
        return {
          quote: entry.content,
          source: sourceTitle,
          journalEntryId: entry.id,
        };
      }
      return { quote: null, source: null };
    }
  }
  return {
    quote: typeof config.quote === "string" ? config.quote : null,
    source: typeof config.source === "string" ? config.source : null,
  };
}

async function resolveSharedInterests(
  db: Database,
  viewerId: string,
  ownerId: string,
  disclosureDeps: DisclosureDeps,
): Promise<ProfileSharedInterestsView> {
  if (viewerId === ownerId) {
    return { commonFavorites: [], sharedClubs: [], sharedDomains: [] };
  }
  const [ownerFavs, viewerFavs, ownerClubs, viewerClubs] = await Promise.all([
    db
      .select({
        subjectType: schema.userFavorites.subjectType,
        subjectId: schema.userFavorites.subjectId,
      })
      .from(schema.userFavorites)
      .where(eq(schema.userFavorites.userId, ownerId))
      .limit(200),
    db
      .select({
        subjectType: schema.userFavorites.subjectType,
        subjectId: schema.userFavorites.subjectId,
      })
      .from(schema.userFavorites)
      .where(eq(schema.userFavorites.userId, viewerId))
      .limit(200),
    db
      .select({
        id: schema.clubs.id,
        name: schema.clubs.name,
        visibility: schema.clubs.visibility,
      })
      .from(schema.clubMembers)
      .innerJoin(schema.clubs, eq(schema.clubs.id, schema.clubMembers.clubId))
      .where(eq(schema.clubMembers.userId, ownerId))
      .limit(50),
    db
      .select({ clubId: schema.clubMembers.clubId })
      .from(schema.clubMembers)
      .where(eq(schema.clubMembers.userId, viewerId))
      .limit(50),
  ]);

  const viewerFavKeys = new Set(
    viewerFavs.map((f) => `${f.subjectType}:${f.subjectId}`),
  );
  const overlapFavs = ownerFavs.filter((f) =>
    viewerFavKeys.has(`${f.subjectType}:${f.subjectId}`),
  );

  const commonFavorites: ProfileMediaItemView[] = [];
  for (const fav of overlapFavs.slice(0, 6)) {
    const allowed = await isSubjectDisclosedToViewer(
      db,
      viewerId,
      ownerId,
      fav.subjectType,
      fav.subjectId,
      disclosureDeps,
    );
    if (!allowed) continue;
    const resolved = await resolveShelfSubject(
      db,
      fav.subjectType,
      fav.subjectId,
    );
    if (resolved) {
      commonFavorites.push({
        subjectType: fav.subjectType,
        subjectId: fav.subjectId,
        title: resolved.title,
        href: resolved.href,
        coverFileId: resolved.coverFileId,
      });
    }
  }

  const viewerClubIds = new Set(viewerClubs.map((c) => c.clubId));
  const sharedClubs = ownerClubs
    .filter((c) => viewerClubIds.has(c.id))
    .slice(0, 6);

  const ownerDomains = new Set(ownerFavs.map((f) => f.subjectType));
  const sharedDomains = [
    ...new Set(
      viewerFavs.map((f) => f.subjectType).filter((d) => ownerDomains.has(d)),
    ),
  ].slice(0, 6);

  return { commonFavorites, sharedClubs, sharedDomains };
}

async function resolveMediaPreferences(
  db: Database,
  deps: { profiles: ProfileService } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  disclosure: OwnerDisclosureSettings,
  sharedClubCache: Map<string, boolean>,
): Promise<ProfileMediaPreferencesView | null> {
  const canSeeStats = await canAccessAudience(
    deps.profiles,
    ownerId,
    viewerId,
    disclosure.statsVisibility,
    sharedClubCache,
    db,
  );
  if (!canSeeStats) return null;

  const isOwner = viewerId === ownerId;
  const domainCounts = new Map<string, number>();

  const [occRows, sessRows, favRows] = await Promise.all([
    db
      .select({
        workType: schema.consumptionOccurrences.workType,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, ownerId),
          eq(schema.consumptionOccurrences.status, "completed"),
          isNull(schema.consumptionOccurrences.dismissedAt),
        ),
      )
      .groupBy(schema.consumptionOccurrences.workType),
    db
      .select({
        mediaType: schema.consumptionSessions.mediaType,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.consumptionSessions)
      .where(
        isOwner
          ? and(
              eq(schema.consumptionSessions.userId, ownerId),
              isNull(schema.consumptionSessions.dismissedAt),
              isNull(schema.consumptionSessions.mergedIntoSessionId),
            )
          : and(
              eq(schema.consumptionSessions.userId, ownerId),
              isNull(schema.consumptionSessions.dismissedAt),
              isNull(schema.consumptionSessions.mergedIntoSessionId),
              sql`${schema.consumptionSessions.visibility} != 'private'`,
            ),
      )
      .groupBy(schema.consumptionSessions.mediaType),
    db
      .select({
        subjectType: schema.userFavorites.subjectType,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.userFavorites)
      .where(eq(schema.userFavorites.userId, ownerId))
      .groupBy(schema.userFavorites.subjectType),
  ]);

  const normalizeDomainKey = (raw: string): string => {
    switch (raw) {
      case "book":
        return "books";
      case "comic":
        return "comics";
      case "audiobook":
        return "audiobooks";
      case "movie":
        return "movies";
      case "album":
      case "track":
        return "music";
      case "tv_show":
      case "tv_episode":
      case "show":
        return "tv";
      case "podcast":
      case "podcast_show":
      case "podcast_episode":
        return "podcasts";
      case "feylore_channel":
      case "live_tv_channel":
      case "live_tv":
        return "live_tv";
      default:
        return raw;
    }
  };

  for (const r of occRows) {
    const key = normalizeDomainKey(r.workType);
    domainCounts.set(key, (domainCounts.get(key) ?? 0) + r.count);
  }
  for (const r of sessRows) {
    const key = normalizeDomainKey(r.mediaType);
    domainCounts.set(key, (domainCounts.get(key) ?? 0) + r.count);
  }
  for (const r of favRows) {
    const key = normalizeDomainKey(r.subjectType);
    domainCounts.set(key, (domainCounts.get(key) ?? 0) + r.count);
  }

  const topDomains = [...domainCounts.entries()]
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([domain, count]) => ({ domain, count }));

  return { topDomains };
}

async function resolveFavoritePerson(
  db: Database,
  ownerId: string,
  config: Record<string, unknown>,
) {
  const personId = typeof config.personId === "string" ? config.personId : null;
  if (personId) {
    const person = await db.query.people.findFirst({
      where: eq(schema.people.id, personId),
    });
    if (person) {
      const credit = await db.query.personCredits.findFirst({
        where: eq(schema.personCredits.peopleId, person.id),
      });
      return {
        person: {
          id: person.id,
          name: person.name,
          href: `/people/${person.slug}`,
          photoFileId: person.photoFileId ?? null,
          role: credit?.role ?? null,
        },
      };
    }
  }
  // Fallback: most-credited person in owner's favorites is out of scope;
  // return first person credit from a favorite book.
  const favorites = await db
    .select()
    .from(schema.userFavorites)
    .where(eq(schema.userFavorites.userId, ownerId))
    .limit(10);
  for (const fav of favorites) {
    if (fav.subjectType === "book") {
      const authors = await db
        .select()
        .from(schema.bookAuthors)
        .where(eq(schema.bookAuthors.bookId, fav.subjectId))
        .limit(1);
      const author = authors[0];
      if (author?.peopleId) {
        const person = await db.query.people.findFirst({
          where: eq(schema.people.id, author.peopleId),
        });
        if (person)
          return {
            person: {
              id: person.id,
              name: person.name,
              href: `/people/${person.slug}`,
              photoFileId: person.photoFileId ?? null,
              role: "Author",
            },
          };
      }
      if (author)
        return {
          person: {
            id: null,
            name: author.name,
            href: null,
            photoFileId: null,
            role: "Author",
          },
        };
    }
  }
  return { person: null };
}

async function resolveFeaturedFriends(
  db: Database,
  deps: {
    profiles: ProfileService;
    socialRelationships?: SocialRelationshipService;
  },
  viewerId: string,
  ownerId: string,
  config: Record<string, unknown>,
) {
  const configuredIds = Array.isArray(config.userIds)
    ? config.userIds
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(0, 8)
    : [];
  const limit =
    typeof config.limit === "number"
      ? Math.min(Math.max(config.limit, 1), 8)
      : 8;

  let candidateIds = configuredIds;
  if (candidateIds.length === 0 && deps.socialRelationships) {
    const friendIds = await deps.socialRelationships.getFriendIds(ownerId);
    candidateIds = friendIds.slice(0, limit);
  }
  if (candidateIds.length === 0) return { items: [] };

  const rows = await db
    .select({
      user: schema.users,
      cosmetics: schema.userProfiles.cosmetics,
    })
    .from(schema.users)
    .leftJoin(
      schema.userProfiles,
      eq(schema.userProfiles.userId, schema.users.id),
    )
    .where(inArray(schema.users.id, candidateIds));

  const byId = new Map(rows.map((r) => [r.user.id, r]));
  const items: Array<{
    userId: string;
    displayName: string;
    discriminator: string;
    profileHandle: string;
    avatarUrl?: string;
    cosmetics: ReturnType<typeof normalizeProfileCosmetics>;
  }> = [];

  for (const id of candidateIds) {
    if (items.length >= limit) break;
    const row = byId.get(id);
    if (!row || row.user.disabledAt) continue;
    const canView = await deps.profiles.canViewProfileAsync(row.user, viewerId);
    if (!canView) continue;
    items.push({
      userId: row.user.id,
      displayName: row.user.displayName,
      discriminator: row.user.discriminator,
      profileHandle: row.user.profileHandle,
      avatarUrl: deps.profiles.avatarUrl(row.user.avatarFileId, row.user.id),
      cosmetics: normalizeProfileCosmetics(row.cosmetics),
    });
  }
  return { items };
}

async function resolveSoundtrack(
  db: Database,
  deps: DisclosureDeps,
  viewerId: string,
  ownerId: string,
  config: Record<string, unknown>,
) {
  const trackId =
    typeof config.trackId === "string" && config.trackId.trim()
      ? config.trackId.trim()
      : null;
  const caption =
    typeof config.caption === "string" && config.caption.trim()
      ? config.caption.trim().slice(0, 140)
      : null;
  if (!trackId) return { track: null, caption };

  const allowed = await isSubjectDisclosedToViewer(
    db,
    viewerId,
    ownerId,
    "track",
    trackId,
    deps,
  );
  if (!allowed) return { track: null, caption: null };

  const track = await db.query.musicTracks.findFirst({
    where: eq(schema.musicTracks.id, trackId),
  });
  if (!track) return { track: null, caption: null };

  const album = await db.query.albums.findFirst({
    where: eq(schema.albums.id, track.albumId),
  });
  const artistRows = album
    ? await db
        .select({ name: schema.musicArtists.name })
        .from(schema.albumArtists)
        .innerJoin(
          schema.musicArtists,
          eq(schema.albumArtists.artistId, schema.musicArtists.id),
        )
        .where(eq(schema.albumArtists.albumId, album.id))
    : [];

  return {
    track: {
      id: track.id,
      title: track.title,
      albumTitle: album?.title ?? null,
      albumHref: album ? `/music/albums/${album.slug}` : null,
      artist: artistRows.map((a) => a.name).join(", ") || null,
      coverFileId: album?.coverFileId ?? null,
      streamUrl: `/api/v1/music/tracks/${encodeURIComponent(track.id)}/stream`,
    },
    caption,
  };
}

export async function resolveArtifactData(
  db: Database,
  deps: {
    profiles: ProfileService;
    audiencePolicy?: ContentAudiencePolicyService;
    socialRelationships?: SocialRelationshipService;
  } & DisclosureDeps,
  viewerId: string,
  ownerId: string,
  artifactType: string,
  config: Record<string, unknown>,
  obsessions: ProfileObsessionView[],
  disclosure: OwnerDisclosureSettings,
  sharedClubCache: Map<string, boolean>,
): Promise<Record<string, unknown> | null> {
  const limit = typeof config.limit === "number" ? config.limit : 6;
  switch (artifactType) {
    case "obsessions":
      return { items: obsessions };
    case "favorites":
      return {
        items: await resolveFavoriteItems(db, viewerId, ownerId, limit, deps),
      };
    case "favorite-quote":
      return resolveFavoriteQuote(db, deps, viewerId, ownerId, config);
    case "currently-reading":
      return {
        items: await resolveCurrentlyReading(
          db,
          deps,
          viewerId,
          ownerId,
          limit,
          disclosure,
          sharedClubCache,
        ),
      };
    case "currently-listening":
      return {
        items: await resolveCurrentlyConsumingByTypes(
          db,
          deps,
          viewerId,
          ownerId,
          limit,
          disclosure,
          sharedClubCache,
          ["audiobook", "podcast_episode", "podcast", "album", "track"],
        ),
      };
    case "currently-watching":
      return {
        items: await resolveCurrentlyConsumingByTypes(
          db,
          deps,
          viewerId,
          ownerId,
          limit,
          disclosure,
          sharedClubCache,
          ["movie", "tv_episode", "show"],
        ),
      };
    case "recent-five-star":
      return {
        items: await resolveRecentFiveStar(
          db,
          deps,
          viewerId,
          ownerId,
          limit,
          disclosure,
          sharedClubCache,
        ),
      };
    case "favorite-person":
      return resolveFavoritePerson(db, ownerId, config);
    case "shelf":
    case "shelf-preview":
      return resolveShelfPreview(db, viewerId, ownerId, config, deps);
    case "club":
      return resolveClubArtifact(db, viewerId, ownerId, config);
    case "recent-activity":
      return {
        items: await resolveRecentActivity(
          db,
          deps,
          viewerId,
          ownerId,
          limit,
          disclosure,
          sharedClubCache,
        ),
      };
    case "journal-highlights":
      return {
        items: await resolveJournalHighlights(
          db,
          deps,
          viewerId,
          ownerId,
          limit,
        ),
      };
    case "featured-friends":
      return resolveFeaturedFriends(db, deps, viewerId, ownerId, config);
    case "soundtrack":
      return resolveSoundtrack(db, deps, viewerId, ownerId, config);
    case "custom-note":
      return {
        title:
          typeof config.title === "string" && config.title.trim()
            ? config.title.trim().slice(0, 80)
            : null,
        body:
          typeof config.body === "string" && config.body.trim()
            ? config.body.trim().slice(0, 600)
            : null,
      };
    case "stats":
    case "yearly-wrapped-summary":
      return resolveStats(
        db,
        deps,
        viewerId,
        ownerId,
        disclosure,
        sharedClubCache,
      );
    case "upcoming-calendar": {
      const allowed = await canAccessAudience(
        deps.profiles,
        viewerId,
        ownerId,
        disclosure.activityVisibility,
        sharedClubCache,
      );
      if (!allowed) return null;
      const limit = Math.min(Math.max(Number(config.limit ?? 5), 1), 10);
      const today = new Date().toISOString().slice(0, 10);
      const rows = await db
        .select({
          id: schema.workReleaseDates.id,
          workType: schema.workReleaseDates.workType,
          workId: schema.workReleaseDates.workId,
          releaseDate: schema.workReleaseDates.releaseDate,
          releaseBucket: schema.workReleaseDates.releaseBucket,
          releaseWindowLabel: schema.workReleaseDates.releaseWindowLabel,
          status: schema.workReleaseDates.status,
        })
        .from(schema.workReleaseDates)
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.userId, ownerId),
            eq(
              schema.libraryMemberships.targetType,
              schema.workReleaseDates.workType,
            ),
            eq(
              schema.libraryMemberships.targetId,
              schema.workReleaseDates.workId,
            ),
          ),
        )
        .where(gte(schema.workReleaseDates.releaseBucket, today))
        .orderBy(asc(schema.workReleaseDates.releaseBucket))
        .limit(limit * 3);

      const items: Array<Record<string, unknown>> = [];
      for (const r of rows) {
        if (items.length >= limit) break;
        const disclosed = await isSubjectDisclosedToViewer(
          db,
          viewerId,
          ownerId,
          r.workType,
          r.workId,
          deps,
        );
        if (!disclosed) continue;
        items.push({
          id: r.id,
          domain: r.workType,
          workId: r.workId,
          date: r.releaseDate ?? r.releaseWindowLabel ?? r.releaseBucket,
          status: r.status,
          href: `/${r.workType === "album" ? "music/albums" : r.workType === "show" ? "tv/shows" : `${r.workType}s`}/${r.workId}`,
        });
      }
      return items.length > 0 ? { items } : null;
    }
    case "wishlist-picks": {
      const limit = Math.min(Math.max(Number(config.limit ?? 6), 1), 12);
      const wishlistId =
        typeof config.wishlistId === "string" ? config.wishlistId : null;
      const wlRows = await db
        .select()
        .from(schema.wishlists)
        .where(
          wishlistId
            ? and(
                eq(schema.wishlists.id, wishlistId),
                eq(schema.wishlists.ownerUserId, ownerId),
              )
            : eq(schema.wishlists.ownerUserId, ownerId),
        );
      const visibleWishlistIds: string[] = [];
      for (const wl of wlRows) {
        const ok = await canAccessAudience(
          deps.profiles,
          viewerId,
          ownerId,
          wl.visibility as "private" | "followers" | "app",
          sharedClubCache,
        );
        if (ok) visibleWishlistIds.push(wl.id);
      }
      if (visibleWishlistIds.length === 0) return null;

      const wItems = await db
        .select()
        .from(schema.wishlistItems)
        .where(
          and(
            inArray(schema.wishlistItems.wishlistId, visibleWishlistIds),
            inArray(schema.wishlistItems.status, [
              "wanted",
              "announced",
              "preordered",
              "ordered",
            ]),
          ),
        )
        .orderBy(asc(schema.wishlistItems.priority))
        .limit(limit);

      if (wItems.length === 0) return null;
      return {
        items: wItems.map((it) => ({
          id: it.id,
          title: it.titleSnapshot,
          creator: it.creatorSnapshot,
          medium: it.acquisitionMedium,
          desiredFormat: it.desiredFormat,
          status: it.status,
          artworkFileId: it.artworkFileId,
        })),
      };
    }
    default:
      return null;
  }
}

export async function buildViewerProfileView(
  deps: ViewDeps,
  userId: string,
  viewer: AuthUser,
): Promise<ViewerProfileView> {
  const {
    db,
    profiles,
    platform,
    goals,
    achievements,
    libraryMembership,
    systemSettings,
    socialRelationships,
    federationPolicy,
    audiencePolicy,
  } = deps;
  const disclosureDeps: DisclosureDeps = { libraryMembership, systemSettings };
  const viewerId = viewer.id;
  const user = await profiles.findById(userId);
  if (!user) throw new NotFoundError("Profile not found");
  const isOwner = viewerId === user.id;
  const canView = await profiles.canViewProfileAsync(user, viewerId);
  if (!canView) throw new NotFoundError("Profile not found");

  const [
    extended,
    links,
    followState,
    relationshipStatus,
    obsessionRows,
    artifactRows,
    disclosure,
    instanceFederationEnabled,
  ] = await Promise.all([
    platform.getProfileRow(user.id),
    platform.listLinks(user.id),
    platform.getFollowState(viewerId, user.id),
    !isOwner && socialRelationships
      ? socialRelationships.getRelationship(viewerId, user.id)
      : Promise.resolve(null),
    platform.listObsessions(user.id),
    platform.listArtifacts(user.id),
    getOwnerDisclosureSettings(db, user.id),
    federationPolicy
      ? federationPolicy.isInstanceEnabled()
      : Promise.resolve(false),
  ]);
  const sharedClubCache = new Map<string, boolean>();

  const obsessions: ProfileObsessionView[] = [];
  for (const row of obsessionRows) {
    obsessions.push(
      await resolveObsessionView(db, viewerId, user.id, row, disclosureDeps),
    );
  }

  const artifacts: ProfileArtifactView[] = [];
  for (const row of artifactRows) {
    if (!isOwner && !row.isVisible) continue;
    const data = await resolveArtifactData(
      db,
      { profiles, audiencePolicy, socialRelationships, ...disclosureDeps },
      viewerId,
      user.id,
      row.artifactType,
      (row.config ?? {}) as Record<string, unknown>,
      obsessions,
      disclosure,
      sharedClubCache,
    );
    artifacts.push({
      id: row.id,
      artifactType: row.artifactType as ProfileArtifactView["artifactType"],
      config: (row.config ?? {}) as Record<string, unknown>,
      sortOrder: row.sortOrder,
      size: (row.size as ProfileArtifactView["size"]) ?? "medium",
      isVisible: row.isVisible,
      data,
    });
  }
  artifacts.sort((a, b) => a.sortOrder - b.sortOrder);
  const [profileGoals, recentAchievements, sharedInterests, mediaPreferences] =
    await Promise.all([
      goals.listForProfile(user.id, isOwner ? user.id : (viewer?.id ?? null)),
      (await achievements.isEnabled())
        ? achievements.recentUserGrants({
            viewer,
            ownerId: user.id,
            viewerMaySeeProfile: true,
            limit: 6,
          })
        : Promise.resolve([] as ProfileAchievementView[]),
      !isOwner
        ? resolveSharedInterests(db, viewerId, user.id, disclosureDeps)
        : Promise.resolve(undefined),
      resolveMediaPreferences(
        db,
        { profiles, ...disclosureDeps },
        viewerId,
        user.id,
        disclosure,
        sharedClubCache,
      ),
    ]);

  return {
    id: user.id,
    displayName: user.displayName,
    discriminator: user.discriminator,
    profileHandle: user.profileHandle,
    pronouns: extended.pronouns ?? null,
    bio: user.bio ?? null,
    avatarUrl: isOwner
      ? profiles.selfAvatarUrl(user.avatarFileId)
      : profiles.avatarUrl(user.avatarFileId, user.id),
    bannerUrl: isOwner
      ? platform.selfBannerUrl(extended.bannerFileId ?? null)
      : platform.bannerUrl(extended.bannerFileId ?? null, user.id),
    profileVisibility:
      user.profileVisibility as ViewerProfileView["profileVisibility"],
    isOwner,
    isFollowing: relationshipStatus?.isFollowing ?? followState.isFollowing,
    relationship: relationshipStatus
      ? {
          isFollowing: relationshipStatus.isFollowing,
          isFollower: relationshipStatus.isFollower,
          isFriend: relationshipStatus.isFriend,
          isMuted: relationshipStatus.isMuted,
          isBlockedByViewer: relationshipStatus.isBlockedByViewer,
          hasBlockedViewer: relationshipStatus.hasBlockedViewer,
        }
      : undefined,
    federation: {
      instanceEnabled: instanceFederationEnabled,
      userEnabled: Boolean(user.federationEnabled),
    },
    sharedInterests,
    mediaPreferences,
    counts: {
      followers: relationshipStatus?.followersCount ?? followState.followers,
      following: relationshipStatus?.followingCount ?? followState.following,
    },
    links,
    obsessions,
    artifacts,
    appearance: {
      accent: extended.accent ?? null,
      cardStyle: extended.cardStyle ?? null,
      heroTreatment: extended.heroTreatment ?? null,
      surfaceTreatment: extended.surfaceTreatment ?? null,
      cosmetics: normalizeProfileCosmetics(extended.cosmetics),
    },
    memberSince: user.createdAt ? user.createdAt.toISOString() : null,
    goals: profileGoals,
    recentAchievements,
  };
}

export async function filterFollowListForViewer(
  deps: ViewDeps,
  viewerId: string,
  rows: Array<{
    user: typeof schema.users.$inferSelect;
    cosmetics?: typeof schema.userProfiles.$inferSelect.cosmetics | null;
  }>,
) {
  const visible: Array<{
    id: string;
    displayName: string;
    discriminator: string;
    profileHandle: string;
    avatarUrl?: string;
    cosmetics?: ReturnType<typeof normalizeProfileCosmetics> | null;
  }> = [];
  for (const row of rows) {
    const canView = await deps.profiles.canViewProfileAsync(row.user, viewerId);
    if (!canView) continue;
    visible.push({
      id: row.user.id,
      displayName: row.user.displayName,
      discriminator: row.user.discriminator,
      profileHandle: row.user.profileHandle,
      avatarUrl: deps.profiles.avatarUrl(row.user.avatarFileId, row.user.id),
      cosmetics: normalizeProfileCosmetics(row.cosmetics),
    });
  }
  return visible;
}

/**
 * Lightweight identity card for hover/focus previews.
 *
 * Same `canViewProfileAsync` gate as the full profile: a viewer who cannot
 * access the profile gets `NotFoundError`, never card metadata. Identity
 * only — no activity, ratings, or contextual event data.
 */
export async function buildProfileCardView(
  deps: ViewDeps,
  userId: string,
  viewerId: string,
): Promise<ProfileCardView> {
  const { profiles, platform } = deps;
  const user = await profiles.findById(userId);
  if (!user) throw new NotFoundError("Profile not found");
  const canView = await profiles.canViewProfileAsync(user, viewerId);
  if (!canView) throw new NotFoundError("Profile not found");

  const [extended, followState] = await Promise.all([
    platform.getProfileRow(user.id),
    platform.getFollowState(viewerId, user.id),
  ]);

  return {
    userId: user.id,
    displayName: user.displayName,
    discriminator: user.discriminator,
    profileHandle: user.profileHandle,
    avatarUrl: profiles.avatarUrl(user.avatarFileId, user.id),
    pronouns: extended.pronouns ?? null,
    bio: truncateProfileCardBio(user.bio),
    followerCount: followState.followers,
    viewerIsFollowing: followState.isFollowing,
    cosmetics: normalizeProfileCosmetics(extended.cosmetics),
  };
}
