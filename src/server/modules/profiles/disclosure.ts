import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { AudienceVisibility } from "../../../shared/settings.js";
import type { ProfileService } from "../users/profile-service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { SystemSettingsService } from "../settings/system-service.js";

export interface OwnerDisclosureSettings {
  activityVisibility: AudienceVisibility;
  ratingsVisibility: AudienceVisibility;
  historyVisibility: AudienceVisibility;
  statsVisibility: AudienceVisibility;
}

function normalizeAudience(raw: unknown): AudienceVisibility {
  if (raw === "app" || raw === "public") return "app";
  if (raw === "followers" || raw === "members" || raw === "friends") {
    return "followers";
  }
  return "private";
}

export async function getOwnerDisclosureSettings(
  db: Database,
  ownerId: string,
): Promise<OwnerDisclosureSettings> {
  const row = await db.query.userPreferences.findFirst({
    where: eq(schema.userPreferences.userId, ownerId),
  });
  const json = row?.settingsJson ?? {};
  return {
    activityVisibility: normalizeAudience(row?.privacyActivity),
    ratingsVisibility: normalizeAudience(json.ratingsVisibility),
    historyVisibility: normalizeAudience(json.historyVisibility),
    statsVisibility: normalizeAudience(json.statsVisibility),
  };
}

export async function canAccessAudience(
  profiles: ProfileService,
  ownerId: string,
  viewerId: string | null,
  audience: AudienceVisibility,
  sharedClubCache?: Map<string, boolean>,
  db?: Database,
): Promise<boolean> {
  if (!viewerId) return false;
  if (viewerId === ownerId) return true;
  if (audience === "private") return false;
  if (await profiles.isBlockedBetween(ownerId, viewerId)) return false;
  if (audience === "app") return true;
  const key = `${viewerId}:${ownerId}`;
  const cached = sharedClubCache?.get(key);
  if (cached !== undefined) return cached;
  let allowed = await profiles.usersShareClub(viewerId, ownerId);
  if (!allowed && db) {
    const follow = await db.query.userFollows.findFirst({
      where: and(
        eq(schema.userFollows.followerUserId, viewerId),
        eq(schema.userFollows.followedUserId, ownerId),
      ),
      columns: { followedUserId: true },
    });
    allowed = Boolean(follow);
  }
  sharedClubCache?.set(key, allowed);
  return allowed;
}

export function moduleForSubjectType(subjectType: string): {
  kind: "media" | "feature" | "core";
  id: string;
} | null {
  switch (subjectType) {
    case "book":
      return { kind: "media", id: "books" };
    case "comic":
      return { kind: "media", id: "comics" };
    case "audiobook":
      return { kind: "media", id: "audiobooks" };
    case "podcast":
    case "podcast_episode":
      return { kind: "core", id: "podcasts" };
    case "album":
    case "track":
      return { kind: "media", id: "music" };
    case "movie":
    case "show":
    case "tv_episode":
    case "live_tv_channel":
      return { kind: "media", id: "video" };
    case "ttrpg":
      return { kind: "feature", id: "ttrpg" };
    case "shelf":
    case "club":
    case "person":
      return { kind: "core", id: subjectType };
    default:
      return null;
  }
}

export interface DisclosureDeps {
  libraryMembership?: LibraryMembershipService;
  systemSettings?: SystemSettingsService;
}

export async function isModuleEnabledForSubject(
  subjectType: string,
  systemSettings?: SystemSettingsService,
): Promise<boolean> {
  if (!systemSettings) return true;
  const mod = moduleForSubjectType(subjectType);
  if (!mod) return false;
  if (mod.kind === "core") return true;
  if (mod.kind === "media") {
    const enabled = await systemSettings.getEnabledModules();
    return enabled.includes(mod.id as (typeof enabled)[number]);
  }
  const enabledFeature = await systemSettings.getEnabledFeatureModules();
  return enabledFeature.includes(mod.id as (typeof enabledFeature)[number]);
}

async function hasLibraryMembership(
  db: Database,
  viewerId: string,
  targetType: string,
  targetId: string,
  libraryMembership?: LibraryMembershipService,
): Promise<boolean> {
  if (libraryMembership) {
    const ids = await libraryMembership.accessibleIdsForUser(
      viewerId,
      targetType,
      [targetId],
    );
    return ids.has(targetId);
  }
  const row = await db.query.libraryMemberships.findFirst({
    where: and(
      eq(schema.libraryMemberships.userId, viewerId),
      eq(schema.libraryMemberships.targetType, targetType),
      eq(schema.libraryMemberships.targetId, targetId),
    ),
    columns: { targetId: true },
  });
  return !!row;
}

/**
 * Verifies whether `viewerId` is authorized to view a named media item or
 * collection in profile artifacts, stats highlights, or activity feeds.
 */
export async function isSubjectDisclosedToViewer(
  db: Database,
  viewerId: string,
  ownerId: string,
  subjectType: string,
  subjectId: string,
  deps: DisclosureDeps = {},
): Promise<boolean> {
  if (!(await isModuleEnabledForSubject(subjectType, deps.systemSettings))) {
    return false;
  }
  if (viewerId === ownerId) return true;

  try {
    if (subjectType === "book" || subjectType === "comic") {
      if (
        await hasLibraryMembership(
          db,
          viewerId,
          subjectType,
          subjectId,
          deps.libraryMembership,
        )
      ) {
        return true;
      }
      const holding = await db.query.physicalHoldings.findFirst({
        where: and(
          eq(schema.physicalHoldings.userId, viewerId),
          eq(schema.physicalHoldings.workType, subjectType),
          eq(schema.physicalHoldings.workId, subjectId),
        ),
        columns: { id: true },
      });
      return !!holding;
    }
    if (
      subjectType === "audiobook" ||
      subjectType === "movie" ||
      subjectType === "album" ||
      subjectType === "show"
    ) {
      return hasLibraryMembership(
        db,
        viewerId,
        subjectType,
        subjectId,
        deps.libraryMembership,
      );
    }
    if (subjectType === "track") {
      const track = await db.query.musicTracks.findFirst({
        where: eq(schema.musicTracks.id, subjectId),
        columns: { id: true, albumId: true },
      });
      if (!track) return false;
      return (
        (await hasLibraryMembership(
          db,
          viewerId,
          "track",
          track.id,
          deps.libraryMembership,
        )) ||
        hasLibraryMembership(
          db,
          viewerId,
          "album",
          track.albumId,
          deps.libraryMembership,
        )
      );
    }
    if (subjectType === "tv_episode") {
      const ep = await db.query.tvEpisodes.findFirst({
        where: eq(schema.tvEpisodes.id, subjectId),
        columns: { id: true, showId: true },
      });
      if (!ep) return false;
      return (
        (await hasLibraryMembership(
          db,
          viewerId,
          "tv_episode",
          ep.id,
          deps.libraryMembership,
        )) ||
        hasLibraryMembership(
          db,
          viewerId,
          "show",
          ep.showId,
          deps.libraryMembership,
        )
      );
    }
    if (subjectType === "podcast") {
      const show = await db.query.podcastShows.findFirst({
        where: eq(schema.podcastShows.id, subjectId),
        columns: { id: true, isPrivate: true, localOwnerId: true },
      });
      if (!show) return false;
      if (show.isPrivate || show.localOwnerId) {
        return show.localOwnerId === viewerId;
      }
      return true;
    }
    if (subjectType === "podcast_episode") {
      const ep = await db.query.podcastEpisodes.findFirst({
        where: eq(schema.podcastEpisodes.id, subjectId),
        columns: { id: true, showId: true },
      });
      if (!ep) return false;
      const show = await db.query.podcastShows.findFirst({
        where: eq(schema.podcastShows.id, ep.showId),
        columns: { id: true, isPrivate: true, localOwnerId: true },
      });
      if (!show) return false;
      if (show.isPrivate || show.localOwnerId) {
        return show.localOwnerId === viewerId;
      }
      return true;
    }
    if (subjectType === "shelf") {
      const shelf = await db.query.shelves.findFirst({
        where: eq(schema.shelves.id, subjectId),
        columns: { id: true, visibility: true, ownerUserId: true },
      });
      if (!shelf) return false;
      return shelf.visibility !== "private" || shelf.ownerUserId === viewerId;
    }
    if (subjectType === "club") {
      const club = await db.query.clubs.findFirst({
        where: eq(schema.clubs.id, subjectId),
        columns: { id: true, visibility: true },
      });
      if (!club) return false;
      if (club.visibility !== "private") return true;
      const member = await db.query.clubMembers.findFirst({
        where: and(
          eq(schema.clubMembers.clubId, club.id),
          eq(schema.clubMembers.userId, viewerId),
        ),
        columns: { clubId: true },
      });
      return !!member;
    }
    if (subjectType === "person") {
      if (!deps.systemSettings) return true;
      const enabled = await deps.systemSettings.getEnabledModules();
      return enabled.includes("people");
    }
  } catch {
    return false;
  }
  return false;
}

export async function batchAccessibleSubjectIds(
  db: Database,
  viewerId: string,
  subjectType: string,
  subjectIds: string[],
): Promise<Set<string>> {
  if (subjectIds.length === 0) return new Set();
  const rows = await db
    .select({ targetId: schema.libraryMemberships.targetId })
    .from(schema.libraryMemberships)
    .where(
      and(
        eq(schema.libraryMemberships.userId, viewerId),
        eq(schema.libraryMemberships.targetType, subjectType),
        inArray(schema.libraryMemberships.targetId, subjectIds),
      ),
    );
  return new Set(rows.map((r) => r.targetId));
}
