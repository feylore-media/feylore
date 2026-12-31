import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import type {
  FeyloreBlockKind,
  FeyloreBlockScheduleRule,
  FeyloreBlockSourceKind,
  FeyloreChannelBranding,
  FeyloreChannelChatMessagePublic,
  FeyloreChannelChatSettings,
  FeyloreChannelKind,
  FeyloreChannelManualItemInput,
  FeyloreChannelPublic,
  FeyloreChannelSlotPublic,
  FeyloreChannelStudioDetail,
  FeyloreChannelTuneInResponse,
  FeyloreChannelVisibility,
  FeyloreChannelWorkType,
  FeylorePlaybackOrder,
  UpsertChannelBlockInput,
} from "../../../shared/live-tv-channels.js";
import {
  channelBrandingSchema,
  channelChatSettingsSchema,
} from "../../../shared/live-tv-channels.js";
import { slugifyTitle } from "../../../shared/media-identity.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import type { PlaybackManifest } from "../../../shared/playback.js";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import type { AuthUser } from "../authorization/service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { PlaybackService } from "../playback/service.js";
import type { PostgresSearchIndex } from "../search/index.js";
import type { LiveTvService } from "../tv/live-tv/service.js";
import type { UserStateService } from "../user-state/service.js";
import type { ChannelRealtimeHub } from "./realtime-hub.js";
import {
  type AuthoritativeResolvedSlot,
  type ChannelScheduleSnapshot,
  type ManualOverrideSnapshot,
  type RevisionTimelineEntry,
  type SnapshotBlockDefinition,
  type SnapshotProgramItem,
  detectScheduleConflicts,
  resolveAuthoritativeTimeline,
} from "./schedule-solver.js";

const DYNAMIC_SOURCE_CHECK_TTL_MS = 30_000;

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatXmltvDate(ms: number): string {
  const iso = new Date(ms).toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)} +0000`;
}

function normalizeBranding(raw: unknown): FeyloreChannelBranding {
  const parsed = channelBrandingSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : channelBrandingSchema.parse({});
}

function normalizeChatSettings(raw: unknown): FeyloreChannelChatSettings {
  const parsed = channelChatSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : channelChatSettingsSchema.parse({});
}

export class FeyloreChannelsService {
  private readonly dynamicCheckCache = new Map<
    string,
    { checkedAt: number; fingerprint: string }
  >();

  constructor(
    private readonly db: Database,
    private readonly libraryMembership: LibraryMembershipService,
    private readonly playback: PlaybackService,
    private readonly liveTv: LiveTvService,
    private readonly realtime: ChannelRealtimeHub,
    private readonly userState: UserStateService,
    private readonly search?: PostgresSearchIndex,
  ) {}

  // --- Slug & Lookup Helpers ---

  private async allocateUniqueSlug(name: string): Promise<string> {
    const base = slugifyTitle(name) || "channel";
    for (let attempt = 0; attempt < 25; attempt++) {
      const candidate =
        attempt === 0 ? base : `${base}-${generateId().slice(-6)}`;
      const existing = await this.db.query.feyloreChannels.findFirst({
        where: eq(schema.feyloreChannels.slug, candidate),
      });
      if (!existing) return candidate;
    }
    return `${base}-${generateId().slice(-8)}`;
  }

  async getChannelRowBySlugOrId(
    slugOrId: string,
  ): Promise<typeof schema.feyloreChannels.$inferSelect> {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        slugOrId,
      );
    const row = await this.db.query.feyloreChannels.findFirst({
      where: isUuid
        ? or(
            eq(schema.feyloreChannels.id, slugOrId),
            eq(schema.feyloreChannels.slug, slugOrId),
          )
        : eq(schema.feyloreChannels.slug, slugOrId),
    });
    if (!row) throw new NotFoundError("Channel not found");
    return row;
  }

  // --- Channel-Level Authorization (Never Bypasses Media Authorization) ---

  async canUserViewChannel(
    channel: typeof schema.feyloreChannels.$inferSelect,
    user: AuthUser,
  ): Promise<boolean> {
    if (channel.ownerUserId === user.id) return true;
    if (user.roleNames.includes("admin")) return true;
    if (channel.visibility === "instance") return true;

    const member = await this.db.query.feyloreChannelMembers.findFirst({
      where: and(
        eq(schema.feyloreChannelMembers.channelId, channel.id),
        eq(schema.feyloreChannelMembers.userId, user.id),
      ),
    });
    if (member) return true;

    if (channel.visibility === "club" && channel.clubId) {
      const clubMember = await this.db.query.clubMembers.findFirst({
        where: and(
          eq(schema.clubMembers.clubId, channel.clubId),
          eq(schema.clubMembers.userId, user.id),
        ),
      });
      if (clubMember) return true;
      if (user.permissions.has(PERMISSIONS.CLUBS_READ)) {
        const club = await this.db.query.clubs.findFirst({
          where: eq(schema.clubs.id, channel.clubId),
        });
        if (club?.visibility === "public") return true;
      }
    }

    return false;
  }

  canUserEditChannel(
    channel: typeof schema.feyloreChannels.$inferSelect,
    user: AuthUser,
  ): boolean {
    if (channel.ownerUserId === user.id) return true;
    if (user.roleNames.includes("admin")) return true;
    return false;
  }

  async canUserModerateChannel(
    channel: typeof schema.feyloreChannels.$inferSelect,
    user: AuthUser,
  ): Promise<boolean> {
    if (this.canUserEditChannel(channel, user)) return true;
    const member = await this.db.query.feyloreChannelMembers.findFirst({
      where: and(
        eq(schema.feyloreChannelMembers.channelId, channel.id),
        eq(schema.feyloreChannelMembers.userId, user.id),
      ),
    });
    if (member?.role === "moderator") return true;
    if (channel.clubId) {
      const clubMember = await this.db.query.clubMembers.findFirst({
        where: and(
          eq(schema.clubMembers.clubId, channel.clubId),
          eq(schema.clubMembers.userId, user.id),
        ),
      });
      if (clubMember?.role === "owner" || clubMember?.role === "moderator") {
        return true;
      }
    }
    return false;
  }

  async requireChannelView(
    slugOrId: string,
    user: AuthUser,
  ): Promise<typeof schema.feyloreChannels.$inferSelect> {
    const channel = await this.getChannelRowBySlugOrId(slugOrId);
    if (!(await this.canUserViewChannel(channel, user))) {
      throw new NotFoundError("Channel not found");
    }
    return channel;
  }

  async requireChannelViewById(
    channelId: string,
    user: AuthUser,
  ): Promise<typeof schema.feyloreChannels.$inferSelect> {
    const channel = await this.db.query.feyloreChannels.findFirst({
      where: eq(schema.feyloreChannels.id, channelId),
    });
    if (!channel || !(await this.canUserViewChannel(channel, user))) {
      throw new NotFoundError("Channel not found");
    }
    return channel;
  }

  async requireChannelEdit(
    slugOrId: string,
    user: AuthUser,
  ): Promise<typeof schema.feyloreChannels.$inferSelect> {
    const channel = await this.getChannelRowBySlugOrId(slugOrId);
    if (!this.canUserEditChannel(channel, user)) {
      if (!(await this.canUserViewChannel(channel, user))) {
        throw new NotFoundError("Channel not found");
      }
      throw new ForbiddenError(
        "You do not have permission to edit this channel",
      );
    }
    return channel;
  }

  // --- Batch Underlying Media Permission Evaluation (Strict Isolation + O(1) Batch Queries) ---

  async batchAuthorizedWorkKeysForViewer(
    viewer: AuthUser,
    refs: Array<{ workType: FeyloreChannelWorkType; workId: string }>,
  ): Promise<Set<string>> {
    const authorized = new Set<string>();
    if (refs.length === 0) return authorized;

    const byType = new Map<FeyloreChannelWorkType, Set<string>>();
    for (const ref of refs) {
      let s = byType.get(ref.workType);
      if (!s) {
        s = new Set();
        byType.set(ref.workType, s);
      }
      s.add(ref.workId);
    }

    const movieIds = Array.from(byType.get("movie") ?? []);
    if (
      movieIds.length > 0 &&
      viewer.permissions.has(PERMISSIONS.MOVIES_READ)
    ) {
      const ok = await this.libraryMembership.accessibleIdsForUser(
        viewer.id,
        "movie",
        movieIds,
      );
      for (const id of ok) authorized.add(`movie:${id}`);
    }

    const epIds = Array.from(byType.get("tv_episode") ?? []);
    if (epIds.length > 0 && viewer.permissions.has(PERMISSIONS.TV_READ)) {
      const ok = await this.libraryMembership.accessibleIdsForUser(
        viewer.id,
        "tv_episode",
        epIds,
      );
      for (const id of ok) authorized.add(`tv_episode:${id}`);
    }

    const audiobookIds = Array.from(byType.get("audiobook") ?? []);
    if (
      audiobookIds.length > 0 &&
      viewer.permissions.has(PERMISSIONS.AUDIOBOOKS_READ)
    ) {
      const ok = await this.libraryMembership.accessibleIdsForUser(
        viewer.id,
        "audiobook",
        audiobookIds,
      );
      for (const id of ok) authorized.add(`audiobook:${id}`);
    }

    const trackIds = Array.from(byType.get("track") ?? []);
    if (trackIds.length > 0 && viewer.permissions.has(PERMISSIONS.MUSIC_READ)) {
      const tracks = await this.db
        .select({
          id: schema.musicTracks.id,
          albumId: schema.musicTracks.albumId,
        })
        .from(schema.musicTracks)
        .where(inArray(schema.musicTracks.id, trackIds));
      const albumIds = Array.from(new Set(tracks.map((t) => t.albumId)));
      const okAlbums = await this.libraryMembership.accessibleIdsForUser(
        viewer.id,
        "album",
        albumIds,
      );
      for (const t of tracks) {
        if (okAlbums.has(t.albumId)) authorized.add(`track:${t.id}`);
      }
    }

    const podcastEpIds = Array.from(byType.get("podcast_episode") ?? []);
    if (
      podcastEpIds.length > 0 &&
      viewer.permissions.has(PERMISSIONS.PODCASTS_READ)
    ) {
      const eps = await this.db
        .select({
          id: schema.podcastEpisodes.id,
          showId: schema.podcastEpisodes.showId,
          localOwnerId: schema.podcastShows.localOwnerId,
          isPrivate: schema.podcastShows.isPrivate,
        })
        .from(schema.podcastEpisodes)
        .innerJoin(
          schema.podcastShows,
          eq(schema.podcastShows.id, schema.podcastEpisodes.showId),
        )
        .where(inArray(schema.podcastEpisodes.id, podcastEpIds));

      const privateShowIds = eps
        .filter((e) => e.isPrivate)
        .map((e) => e.showId);
      const subscribedPrivateShows = new Set<string>();
      if (privateShowIds.length > 0) {
        const subs = await this.db
          .select({ showId: schema.podcastSubscriptions.showId })
          .from(schema.podcastSubscriptions)
          .where(
            and(
              eq(schema.podcastSubscriptions.userId, viewer.id),
              inArray(
                schema.podcastSubscriptions.showId,
                Array.from(new Set(privateShowIds)),
              ),
            ),
          );
        for (const s of subs) subscribedPrivateShows.add(s.showId);
      }

      for (const ep of eps) {
        if (ep.localOwnerId && ep.localOwnerId !== viewer.id) continue;
        if (ep.isPrivate && !subscribedPrivateShows.has(ep.showId)) continue;
        authorized.add(`podcast_episode:${ep.id}`);
      }
    }

    const liveChannelIds = Array.from(byType.get("live_tv_channel") ?? []);
    if (
      liveChannelIds.length > 0 &&
      viewer.permissions.has(PERMISSIONS.TV_READ)
    ) {
      const rows = await this.db
        .select({
          id: schema.liveTvChannels.id,
          enabled: schema.liveTvChannels.enabled,
          ownerUserId: schema.liveTvPlaylists.ownerUserId,
        })
        .from(schema.liveTvChannels)
        .innerJoin(
          schema.liveTvPlaylists,
          eq(schema.liveTvPlaylists.id, schema.liveTvChannels.playlistId),
        )
        .where(inArray(schema.liveTvChannels.id, liveChannelIds));
      for (const r of rows) {
        if (!r.enabled) continue;
        if (r.ownerUserId !== null && r.ownerUserId !== viewer.id) continue;
        authorized.add(`live_tv_channel:${r.id}`);
      }
    }

    return authorized;
  }

  private projectSlotForViewer(
    slot: AuthoritativeResolvedSlot,
    authorizedKeys: Set<string>,
    branding: FeyloreChannelBranding,
  ): FeyloreChannelSlotPublic {
    if (slot.isIntermission || !slot.workType || !slot.workId) {
      return {
        slotId: slot.slotId,
        blockId: slot.blockId,
        blockName: slot.blockName,
        startsAt: new Date(slot.startsAtMs).toISOString(),
        endsAt: new Date(slot.endsAtMs).toISOString(),
        durationSeconds: slot.durationSeconds,
        isIntermission: true,
        isOverride: slot.isOverride,
        authorized: true,
        workType: null,
        workId: null,
        title: slot.title,
        subtitle: slot.subtitle,
        mediaKind: "intermission",
        artworkUrl: null,
      };
    }

    const isAuth = authorizedKeys.has(`${slot.workType}:${slot.workId}`);
    if (!isAuth) {
      // Strictly redact protected metadata, identifiers, and artwork while keeping
      // the authoritative channel timeline intact!
      return {
        slotId: slot.slotId,
        blockId: slot.blockId,
        blockName: slot.blockName,
        startsAt: new Date(slot.startsAtMs).toISOString(),
        endsAt: new Date(slot.endsAtMs).toISOString(),
        durationSeconds: slot.durationSeconds,
        isIntermission: false,
        isOverride: slot.isOverride,
        authorized: false,
        workType: null,
        workId: null,
        title: branding.intermissionTitle || "Unavailable Programming",
        subtitle:
          branding.intermissionSubtitle ||
          "This scheduled item is outside your authorized library. Programming resumes automatically at the next scheduled slot.",
        mediaKind: "intermission",
        artworkUrl: null,
      };
    }

    return {
      slotId: slot.slotId,
      blockId: slot.blockId,
      blockName: slot.blockName,
      startsAt: new Date(slot.startsAtMs).toISOString(),
      endsAt: new Date(slot.endsAtMs).toISOString(),
      durationSeconds: slot.durationSeconds,
      isIntermission: false,
      isOverride: slot.isOverride,
      authorized: true,
      workType: slot.workType,
      workId: slot.workId,
      title: slot.title,
      subtitle: slot.subtitle,
      mediaKind: slot.mediaKind,
      artworkUrl: slot.artworkUrl,
    };
  }

  // --- Underlying Item & Dynamic Collection Resolution ---

  private async findPrimaryRepresentationForWork(
    workType: "movie" | "tv_episode" | "audiobook" | "podcast_episode",
    workId: string,
  ): Promise<{
    representationId: string | null;
    durationSeconds: number | null;
  }> {
    const rows = await this.db
      .select({
        repId: schema.representations.id,
        fileId: schema.representationFiles.fileId,
      })
      .from(schema.creativeWorkExpressions)
      .innerJoin(
        schema.creativeWorkManifestations,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .innerJoin(
        schema.representations,
        eq(
          schema.representations.manifestationId,
          schema.creativeWorkManifestations.id,
        ),
      )
      .leftJoin(
        schema.representationFiles,
        eq(
          schema.representationFiles.representationId,
          schema.representations.id,
        ),
      )
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, workType),
          eq(schema.creativeWorkExpressions.workId, workId),
          isNull(schema.representations.unavailableAt),
        ),
      )
      .limit(5);

    const first = rows[0];
    if (!first) return { representationId: null, durationSeconds: null };

    let techDuration: number | null = null;
    if (first.fileId) {
      const tech = await this.db.query.fileTechnicalMetadata.findFirst({
        where: eq(schema.fileTechnicalMetadata.fileId, first.fileId),
      });
      if (
        typeof tech?.payload?.durationSeconds === "number" &&
        tech.payload.durationSeconds > 0
      ) {
        techDuration = Math.round(tech.payload.durationSeconds);
      }
    }
    return {
      representationId: first.repId,
      durationSeconds: techDuration,
    };
  }

  private async resolveProgramItemForOwner(
    ownerUser: AuthUser,
    ref: {
      workType: FeyloreChannelWorkType;
      workId: string;
      weight?: number;
      maxDurationSeconds?: number;
    },
    blockDefaultLiveCapMinutes?: number,
  ): Promise<{
    item: SnapshotProgramItem | null;
    isPrivateOrPersonalSource: boolean;
  }> {
    const weight = Math.max(1, Math.min(20, ref.weight ?? 1));

    // Channel owner must themselves have access to program an item!
    const ownerAuth = await this.batchAuthorizedWorkKeysForViewer(ownerUser, [
      { workType: ref.workType, workId: ref.workId },
    ]);
    if (!ownerAuth.has(`${ref.workType}:${ref.workId}`)) {
      return { item: null, isPrivateOrPersonalSource: false };
    }

    if (ref.workType === "movie") {
      const movie = await this.db.query.movies.findFirst({
        where: eq(schema.movies.id, ref.workId),
      });
      if (!movie) return { item: null, isPrivateOrPersonalSource: false };
      const rep = await this.findPrimaryRepresentationForWork(
        "movie",
        movie.id,
      );
      const dur =
        movie.runtimeSeconds ??
        rep.durationSeconds ??
        ref.maxDurationSeconds ??
        5400;
      return {
        item: {
          workType: "movie",
          workId: movie.id,
          title: movie.title,
          subtitle: movie.releaseDate ? movie.releaseDate.slice(0, 4) : null,
          mediaKind: "video",
          durationSeconds: dur,
          artworkUrl: movie.coverFileId
            ? `/api/v1/files/${movie.coverFileId}/content`
            : null,
          representationId: rep.representationId,
          weight,
        },
        isPrivateOrPersonalSource: false,
      };
    }

    if (ref.workType === "tv_episode") {
      const ep = await this.db.query.tvEpisodes.findFirst({
        where: eq(schema.tvEpisodes.id, ref.workId),
      });
      if (!ep) return { item: null, isPrivateOrPersonalSource: false };
      const [show, season, rep] = await Promise.all([
        this.db.query.tvShows.findFirst({
          where: eq(schema.tvShows.id, ep.showId),
        }),
        this.db.query.tvSeasons.findFirst({
          where: eq(schema.tvSeasons.id, ep.seasonId),
        }),
        this.findPrimaryRepresentationForWork("tv_episode", ep.id),
      ]);
      const code = `S${String(season?.seasonNumber ?? 1).padStart(2, "0")}E${String(ep.episodeNumber).padStart(2, "0")}`;
      const artworkFileId = ep.coverFileId ?? show?.coverFileId ?? null;
      return {
        item: {
          workType: "tv_episode",
          workId: ep.id,
          title: ep.title,
          subtitle: show ? `${show.title} · ${code}` : code,
          mediaKind: "video",
          durationSeconds:
            ep.runtimeSeconds ??
            rep.durationSeconds ??
            ref.maxDurationSeconds ??
            1800,
          artworkUrl: artworkFileId
            ? `/api/v1/files/${artworkFileId}/content`
            : null,
          representationId: rep.representationId,
          weight,
        },
        isPrivateOrPersonalSource: false,
      };
    }

    if (ref.workType === "track") {
      const track = await this.db.query.musicTracks.findFirst({
        where: eq(schema.musicTracks.id, ref.workId),
      });
      if (!track) return { item: null, isPrivateOrPersonalSource: false };
      const album = await this.db.query.albums.findFirst({
        where: eq(schema.albums.id, track.albumId),
      });
      return {
        item: {
          workType: "track",
          workId: track.id,
          title: track.title,
          subtitle:
            [track.artistCreditText, album?.title]
              .filter(Boolean)
              .join(" · ") || null,
          mediaKind: "audio",
          durationSeconds:
            track.durationSeconds ?? ref.maxDurationSeconds ?? 210,
          artworkUrl: album?.coverFileId
            ? `/api/v1/files/${album.coverFileId}/content`
            : null,
          representationId: track.representationId ?? null,
          weight,
        },
        isPrivateOrPersonalSource: false,
      };
    }

    if (ref.workType === "podcast_episode") {
      const ep = await this.db.query.podcastEpisodes.findFirst({
        where: eq(schema.podcastEpisodes.id, ref.workId),
      });
      if (!ep) return { item: null, isPrivateOrPersonalSource: false };
      const show = await this.db.query.podcastShows.findFirst({
        where: eq(schema.podcastShows.id, ep.showId),
      });
      const rep = await this.findPrimaryRepresentationForWork(
        "podcast_episode",
        ep.id,
      );
      return {
        item: {
          workType: "podcast_episode",
          workId: ep.id,
          title: ep.title,
          subtitle: show?.title ?? null,
          mediaKind: "audio",
          durationSeconds:
            ep.durationSeconds ??
            rep.durationSeconds ??
            ref.maxDurationSeconds ??
            1800,
          artworkUrl: show?.coverFileId
            ? `/api/v1/files/${show.coverFileId}/content`
            : null,
          representationId: rep.representationId,
          weight,
        },
        isPrivateOrPersonalSource: Boolean(
          show?.localOwnerId || show?.isPrivate,
        ),
      };
    }

    if (ref.workType === "audiobook") {
      const ab = await this.db.query.audiobooks.findFirst({
        where: eq(schema.audiobooks.id, ref.workId),
      });
      if (!ab) return { item: null, isPrivateOrPersonalSource: false };
      const rep = await this.findPrimaryRepresentationForWork(
        "audiobook",
        ab.id,
      );
      return {
        item: {
          workType: "audiobook",
          workId: ab.id,
          title: ab.title,
          subtitle: ab.subtitle ?? null,
          mediaKind: "audio",
          durationSeconds:
            rep.durationSeconds ?? ref.maxDurationSeconds ?? 3600,
          artworkUrl: ab.coverFileId
            ? `/api/v1/files/${ab.coverFileId}/content`
            : null,
          representationId: rep.representationId,
          weight,
        },
        isPrivateOrPersonalSource: false,
      };
    }

    if (ref.workType === "live_tv_channel") {
      const explicitCapSec =
        ref.maxDurationSeconds ??
        (blockDefaultLiveCapMinutes
          ? blockDefaultLiveCapMinutes * 60
          : undefined);
      if (!explicitCapSec || explicitCapSec < 60) {
        throw new ValidationError(
          "Live stream items with unknown duration require an explicit slot duration cap (maxDurationSeconds or maxLiveDurationMinutes)",
        );
      }
      const ch = await this.db.query.liveTvChannels.findFirst({
        where: eq(schema.liveTvChannels.id, ref.workId),
      });
      if (!ch || !ch.enabled) {
        return { item: null, isPrivateOrPersonalSource: false };
      }
      const pl = await this.db.query.liveTvPlaylists.findFirst({
        where: eq(schema.liveTvPlaylists.id, ch.playlistId),
      });
      return {
        item: {
          workType: "live_tv_channel",
          workId: ch.id,
          title: ch.name,
          subtitle: ch.groupTitle ?? "Live Relay",
          mediaKind: ch.mediaKind === "audio" ? "audio" : "video",
          durationSeconds: explicitCapSec,
          artworkUrl: ch.logoUrl
            ? `/api/v1/tv/live/channels/${ch.id}/logo`
            : null,
          representationId: null,
          weight,
        },
        isPrivateOrPersonalSource: Boolean(pl?.ownerUserId),
      };
    }

    return { item: null, isPrivateOrPersonalSource: false };
  }

  private async expandBlockSourceRefs(
    ownerUser: AuthUser,
    block: {
      sourceKind: FeyloreBlockSourceKind;
      sourceId: string | null;
      manualItems: FeyloreChannelManualItemInput[];
      scheduleRule: FeyloreBlockScheduleRule;
    },
  ): Promise<FeyloreChannelManualItemInput[]> {
    if (block.sourceKind === "manual_items") {
      return block.manualItems;
    }
    const sourceId = block.sourceId?.trim();
    if (!sourceId) return [];

    if (block.sourceKind === "show") {
      const eps = await this.db
        .select({
          id: schema.tvEpisodes.id,
          seasonNumber: schema.tvSeasons.seasonNumber,
          episodeNumber: schema.tvEpisodes.episodeNumber,
          sortOrder: schema.tvEpisodes.sortOrder,
        })
        .from(schema.tvEpisodes)
        .innerJoin(
          schema.tvSeasons,
          eq(schema.tvSeasons.id, schema.tvEpisodes.seasonId),
        )
        .where(eq(schema.tvEpisodes.showId, sourceId))
        .orderBy(
          asc(schema.tvSeasons.seasonNumber),
          asc(schema.tvEpisodes.sortOrder),
          asc(schema.tvEpisodes.episodeNumber),
        )
        .limit(500);
      return eps.map((e) => ({
        workType: "tv_episode" as const,
        workId: e.id,
        weight: 1,
      }));
    }

    if (block.sourceKind === "album") {
      const tracks = await this.db
        .select({ id: schema.musicTracks.id })
        .from(schema.musicTracks)
        .where(eq(schema.musicTracks.albumId, sourceId))
        .orderBy(
          asc(schema.musicTracks.discNumber),
          asc(schema.musicTracks.trackNumber),
        )
        .limit(500);
      return tracks.map((t) => ({
        workType: "track" as const,
        workId: t.id,
        weight: 1,
      }));
    }

    if (block.sourceKind === "playlist") {
      const pl = await this.db.query.musicPlaylists.findFirst({
        where: and(
          eq(schema.musicPlaylists.id, sourceId),
          eq(schema.musicPlaylists.userId, ownerUser.id),
        ),
      });
      if (!pl) return [];
      const rows = await this.db
        .select({ trackId: schema.musicPlaylistTracks.trackId })
        .from(schema.musicPlaylistTracks)
        .where(eq(schema.musicPlaylistTracks.playlistId, pl.id))
        .orderBy(asc(schema.musicPlaylistTracks.position))
        .limit(500);
      return rows.map((r) => ({
        workType: "track" as const,
        workId: r.trackId,
        weight: 1,
      }));
    }

    if (block.sourceKind === "shelf") {
      const shelf = await this.db.query.shelves.findFirst({
        where: eq(schema.shelves.id, sourceId),
      });
      if (
        !shelf ||
        (shelf.ownerUserId !== ownerUser.id && shelf.visibility === "private")
      ) {
        return [];
      }
      const items = await this.db
        .select()
        .from(schema.shelfItems)
        .where(eq(schema.shelfItems.shelfId, shelf.id))
        .orderBy(
          asc(schema.shelfItems.sortOrder),
          asc(schema.shelfItems.addedAt),
        )
        .limit(500);
      const out: FeyloreChannelManualItemInput[] = [];
      for (const item of items) {
        if (
          item.subjectType === "movie" ||
          item.subjectType === "tv_episode" ||
          item.subjectType === "track" ||
          item.subjectType === "podcast_episode" ||
          item.subjectType === "audiobook"
        ) {
          out.push({
            workType: item.subjectType,
            workId: item.subjectId,
            weight: 1,
          });
        } else if (item.subjectType === "show") {
          const showEps = await this.expandBlockSourceRefs(ownerUser, {
            sourceKind: "show",
            sourceId: item.subjectId,
            manualItems: [],
            scheduleRule: block.scheduleRule,
          });
          out.push(...showEps);
        } else if (item.subjectType === "album") {
          const albumTracks = await this.expandBlockSourceRefs(ownerUser, {
            sourceKind: "album",
            sourceId: item.subjectId,
            manualItems: [],
            scheduleRule: block.scheduleRule,
          });
          out.push(...albumTracks);
        }
      }
      return out.slice(0, 500);
    }

    if (block.sourceKind === "order") {
      const order = await this.db.query.mediaOrders.findFirst({
        where: eq(schema.mediaOrders.id, sourceId),
      });
      if (!order) return [];
      const rev = await this.db.query.mediaOrderRevisions.findFirst({
        where: and(
          eq(schema.mediaOrderRevisions.orderId, order.id),
          eq(
            schema.mediaOrderRevisions.revisionNumber,
            order.currentRevisionNumber,
          ),
        ),
      });
      if (!rev) return [];
      const entries = await this.db
        .select()
        .from(schema.mediaOrderRevisionEntries)
        .where(eq(schema.mediaOrderRevisionEntries.revisionId, rev.id))
        .orderBy(asc(schema.mediaOrderRevisionEntries.position))
        .limit(500);
      const out: FeyloreChannelManualItemInput[] = [];
      for (const entry of entries) {
        const st = entry.resolvedSubjectType;
        const sid = entry.resolvedSubjectId;
        if (!st || !sid) continue;
        if (
          st === "movie" ||
          st === "tv_episode" ||
          st === "track" ||
          st === "podcast_episode" ||
          st === "audiobook"
        ) {
          out.push({ workType: st, workId: sid, weight: 1 });
        } else if (st === "show") {
          const showEps = await this.expandBlockSourceRefs(ownerUser, {
            sourceKind: "show",
            sourceId: sid,
            manualItems: [],
            scheduleRule: block.scheduleRule,
          });
          out.push(...showEps);
        } else if (st === "album") {
          const albumTracks = await this.expandBlockSourceRefs(ownerUser, {
            sourceKind: "album",
            sourceId: sid,
            manualItems: [],
            scheduleRule: block.scheduleRule,
          });
          out.push(...albumTracks);
        }
      }
      return out.slice(0, 500);
    }

    return [];
  }

  private async loadOwnerAuthUser(ownerUserId: string): Promise<AuthUser> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, ownerUserId),
    });
    if (!user) throw new NotFoundError("Channel owner not found");

    const permRows = await this.db
      .select({ key: schema.permissions.key, roleName: schema.roles.name })
      .from(schema.userRoles)
      .innerJoin(schema.roles, eq(schema.userRoles.roleId, schema.roles.id))
      .leftJoin(
        schema.rolePermissions,
        eq(schema.roles.id, schema.rolePermissions.roleId),
      )
      .leftJoin(
        schema.permissions,
        eq(schema.rolePermissions.permissionId, schema.permissions.id),
      )
      .where(eq(schema.userRoles.userId, ownerUserId));

    const perms = new Set<
      import("../../../shared/permissions.js").Permission
    >();
    const roles = new Set<string>();
    for (const r of permRows) {
      if (r.key) {
        perms.add(r.key as import("../../../shared/permissions.js").Permission);
      }
      if (r.roleName) roles.add(r.roleName);
    }

    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      discriminator: user.discriminator,
      profileHandle: user.profileHandle,
      locale: user.locale,
      permissions: perms,
      roleNames: Array.from(roles),
      sessionId: "channel-owner-snapshot",
    };
  }

  private async buildScheduleSnapshotForBlocks(
    channel: {
      channelKind: FeyloreChannelKind;
      branding: FeyloreChannelBranding;
      visibility: FeyloreChannelVisibility;
    },
    ownerUser: AuthUser,
    blocks: Array<{
      id: string;
      sortOrder: number;
      name: string;
      blockKind: FeyloreBlockKind;
      playbackOrder: FeylorePlaybackOrder;
      repeatAvoidanceWindow: number;
      sourceKind: FeyloreBlockSourceKind;
      sourceId: string | null;
      manualItems: FeyloreChannelManualItemInput[];
      scheduleRule: FeyloreBlockScheduleRule;
      weight: number;
      isIntermission: boolean;
    }>,
  ): Promise<{
    snapshot: ChannelScheduleSnapshot;
    accessibilityWarnings: string[];
    fingerprint: string;
  }> {
    const snapshotBlocks: SnapshotBlockDefinition[] = [];
    let personalOrPrivateCount = 0;
    let totalResolvedItems = 0;

    for (const block of [...blocks].sort((a, b) => a.sortOrder - b.sortOrder)) {
      const refs = await this.expandBlockSourceRefs(ownerUser, block);
      const liveCapMin =
        block.scheduleRule.maxLiveDurationMinutes ??
        block.scheduleRule.durationMinutes;
      const resolvedItems: SnapshotProgramItem[] = [];

      for (const ref of refs) {
        const { item, isPrivateOrPersonalSource } =
          await this.resolveProgramItemForOwner(ownerUser, ref, liveCapMin);
        if (!item) continue;
        // Enforce channelKind media filter ('video' vs 'audio' vs 'mixed')
        if (channel.channelKind === "video" && item.mediaKind !== "video") {
          continue;
        }
        if (channel.channelKind === "audio" && item.mediaKind !== "audio") {
          continue;
        }
        resolvedItems.push(item);
        totalResolvedItems++;
        if (isPrivateOrPersonalSource) personalOrPrivateCount++;
      }

      snapshotBlocks.push({
        id: block.id,
        sortOrder: block.sortOrder,
        name: block.name,
        blockKind: block.blockKind,
        playbackOrder: block.playbackOrder,
        repeatAvoidanceWindow: block.repeatAvoidanceWindow,
        scheduleRule: block.scheduleRule,
        weight: block.weight,
        isIntermission: block.isIntermission,
        items: resolvedItems,
      });
    }

    const warnings: string[] = [];
    if (totalResolvedItems === 0) {
      warnings.push(
        "No playable items match this channel's media kind yet; the channel will display its intermission card until items are added.",
      );
    }
    if (personalOrPrivateCount > 0 && channel.visibility !== "private") {
      warnings.push(
        `${personalOrPrivateCount} programmed item(s) originate from personal IPTV or private local sources and will display a neutral intermission card to other viewers.`,
      );
    }
    if (totalResolvedItems > 0 && channel.visibility !== "private") {
      warnings.push(
        "Viewers without underlying library access to a scheduled item see a neutral intermission card for that slot while preserving the authoritative channel timeline.",
      );
    }

    const snapshot: ChannelScheduleSnapshot = {
      blocks: snapshotBlocks,
      intermissionTitle:
        channel.branding.intermissionTitle || "Programming Intermission",
      intermissionSubtitle: channel.branding.intermissionSubtitle ?? null,
    };

    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify(
          snapshotBlocks.map((b) => [
            b.id,
            b.items.map(
              (i) => `${i.workType}:${i.workId}:${i.durationSeconds}`,
            ),
          ]),
        ),
      )
      .digest("hex");

    return { snapshot, accessibilityWarnings: warnings, fingerprint };
  }

  private async loadChannelRevisions(
    channel: typeof schema.feyloreChannels.$inferSelect,
    nowMs = Date.now(),
  ): Promise<RevisionTimelineEntry[]> {
    const rows = await this.db
      .select()
      .from(schema.feyloreChannelScheduleRevisions)
      .where(eq(schema.feyloreChannelScheduleRevisions.channelId, channel.id))
      .orderBy(asc(schema.feyloreChannelScheduleRevisions.revisionNumber));

    const entries: RevisionTimelineEntry[] = rows.map((r) => ({
      revisionNumber: r.revisionNumber,
      effectiveAtMs: r.effectiveAt.getTime(),
      snapshot: r.snapshotJson as unknown as ChannelScheduleSnapshot,
    }));

    // Bounded check for dynamic collection edits (Shelf/Order/Playlist/Show/Album):
    // If a dynamic collection changed, commit a new revision strictly at the NEXT slot boundary
    // so currently playing items NEVER change retroactively and concurrent requests serialize safely!
    const cached = this.dynamicCheckCache.get(channel.id);
    if (!cached || nowMs - cached.checkedAt > DYNAMIC_SOURCE_CHECK_TTL_MS) {
      const blocks = await this.db
        .select()
        .from(schema.feyloreChannelBlocks)
        .where(eq(schema.feyloreChannelBlocks.channelId, channel.id))
        .orderBy(asc(schema.feyloreChannelBlocks.sortOrder));

      const hasDynamic = blocks.some((b) => b.sourceKind !== "manual_items");
      if (!hasDynamic) {
        this.dynamicCheckCache.set(channel.id, {
          checkedAt: nowMs,
          fingerprint: "static",
        });
        return entries;
      }

      const ownerUser = await this.loadOwnerAuthUser(channel.ownerUserId);
      const branding = normalizeBranding(channel.brandingJson);
      const built = await this.buildScheduleSnapshotForBlocks(
        {
          channelKind: channel.channelKind as FeyloreChannelKind,
          branding,
          visibility: channel.visibility as FeyloreChannelVisibility,
        },
        ownerUser,
        blocks.map((b) => ({
          id: b.id,
          sortOrder: b.sortOrder,
          name: b.name,
          blockKind: b.blockKind as FeyloreBlockKind,
          playbackOrder: b.playbackOrder as FeylorePlaybackOrder,
          repeatAvoidanceWindow: b.repeatAvoidanceWindow,
          sourceKind: b.sourceKind as FeyloreBlockSourceKind,
          sourceId: b.sourceId,
          manualItems: (b.manualItemsJson ??
            []) as FeyloreChannelManualItemInput[],
          scheduleRule: (b.scheduleRuleJson ?? {}) as FeyloreBlockScheduleRule,
          weight: b.weight,
          isIntermission: b.isIntermission,
        })),
      );

      const latest = entries[entries.length - 1];
      const latestFp = latest
        ? createHash("sha256")
            .update(
              JSON.stringify(
                latest.snapshot.blocks.map((b) => [
                  b.id,
                  b.items.map(
                    (i) => `${i.workType}:${i.workId}:${i.durationSeconds}`,
                  ),
                ]),
              ),
            )
            .digest("hex")
        : "";

      this.dynamicCheckCache.set(channel.id, {
        checkedAt: nowMs,
        fingerprint: built.fingerprint,
      });

      if (built.fingerprint !== latestFp && entries.length > 0) {
        // Compute current authoritative slot end boundary so active item NEVER shifts
        const activeSlots = resolveAuthoritativeTimeline({
          channelId: channel.id,
          epochAtMs: channel.epochAt.getTime(),
          timezone: channel.timezone,
          revisions: entries,
          windowStartMs: nowMs,
          windowEndMs: nowMs + 1000,
        });
        const boundaryMs = activeSlots[0]?.endsAtMs ?? nowMs;
        const committed = await this.commitSnapshotAtBoundary(
          channel.id,
          built.snapshot,
          new Date(Math.max(nowMs, boundaryMs)),
          built.accessibilityWarnings,
        );
        if (committed) {
          return this.db
            .select()
            .from(schema.feyloreChannelScheduleRevisions)
            .where(
              eq(schema.feyloreChannelScheduleRevisions.channelId, channel.id),
            )
            .orderBy(asc(schema.feyloreChannelScheduleRevisions.revisionNumber))
            .then((updated) =>
              updated.map((r) => ({
                revisionNumber: r.revisionNumber,
                effectiveAtMs: r.effectiveAt.getTime(),
                snapshot: r.snapshotJson as unknown as ChannelScheduleSnapshot,
              })),
            );
        }
      }
    }

    return entries;
  }

  private async commitSnapshotAtBoundary(
    channelId: string,
    snapshot: ChannelScheduleSnapshot,
    effectiveAt: Date,
    accessibilityWarnings: string[] = [],
  ): Promise<number | null> {
    return this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(schema.feyloreChannels)
        .where(eq(schema.feyloreChannels.id, channelId))
        .for("update");
      if (!locked) return null;

      // Remove any pending future revisions scheduled at or after effectiveAt so boundaries stay monotonic
      await tx
        .delete(schema.feyloreChannelScheduleRevisions)
        .where(
          and(
            eq(schema.feyloreChannelScheduleRevisions.channelId, channelId),
            gt(
              schema.feyloreChannelScheduleRevisions.effectiveAt,
              new Date(effectiveAt.getTime() - 1),
            ),
            gt(schema.feyloreChannelScheduleRevisions.revisionNumber, 1),
          ),
        );

      const latestRows = await tx
        .select({
          rev: schema.feyloreChannelScheduleRevisions.revisionNumber,
        })
        .from(schema.feyloreChannelScheduleRevisions)
        .where(eq(schema.feyloreChannelScheduleRevisions.channelId, channelId))
        .orderBy(desc(schema.feyloreChannelScheduleRevisions.revisionNumber))
        .limit(1);

      const nextRev = (latestRows[0]?.rev ?? 0) + 1;
      await tx.insert(schema.feyloreChannelScheduleRevisions).values({
        id: generateId(),
        channelId,
        revisionNumber: nextRev,
        effectiveAt,
        epochAt: locked.epochAt,
        timezone: locked.timezone,
        seed: `${channelId}:rev${nextRev}`,
        snapshotJson: snapshot as unknown as Record<string, unknown>,
        accessibilityWarningsJson: accessibilityWarnings,
      });

      await tx
        .update(schema.feyloreChannels)
        .set({
          currentRevision: nextRev,
          updatedAt: new Date(),
        })
        .where(eq(schema.feyloreChannels.id, channelId));

      return nextRev;
    });
  }

  // --- Channel CRUD & Studio Operations ---

  async createChannel(
    actor: AuthUser,
    input: {
      name: string;
      callsign?: string;
      channelNumber?: number | null;
      description?: string;
      visibility?: FeyloreChannelVisibility;
      clubId?: string | null;
      channelKind?: FeyloreChannelKind;
      timezone?: string;
      branding?: FeyloreChannelBranding;
      chatSettings?: FeyloreChannelChatSettings;
      blocks?: UpsertChannelBlockInput[];
    },
  ): Promise<FeyloreChannelStudioDetail> {
    const visibility: FeyloreChannelVisibility = input.visibility ?? "private";
    if (
      visibility === "instance" &&
      !actor.roleNames.includes("admin") &&
      !actor.roleNames.includes("curator") &&
      !actor.permissions.has(PERMISSIONS.SHELF_PUBLISH)
    ) {
      throw new ForbiddenError(
        "Publishing an instance-wide channel requires curator or publish permissions",
      );
    }

    if (visibility === "club") {
      if (!input.clubId) {
        throw new ValidationError("Club visibility requires selecting a Club");
      }
      const membership = await this.db.query.clubMembers.findFirst({
        where: and(
          eq(schema.clubMembers.clubId, input.clubId),
          eq(schema.clubMembers.userId, actor.id),
        ),
      });
      if (!membership && !actor.roleNames.includes("admin")) {
        throw new ForbiddenError("You must be a member of the selected Club");
      }
    }

    const id = generateId();
    const slug = await this.allocateUniqueSlug(input.name);
    const epochAt = new Date();
    const branding = normalizeBranding(input.branding);
    const chatSettings = normalizeChatSettings(input.chatSettings);
    const channelKind: FeyloreChannelKind = input.channelKind ?? "video";
    const timezone = input.timezone || "UTC";

    const blockRows = (input.blocks ?? []).map((b, idx) => ({
      id: b.id ?? generateId(),
      sortOrder: idx,
      name: b.name,
      blockKind: b.blockKind,
      playbackOrder: b.playbackOrder,
      repeatAvoidanceWindow: b.repeatAvoidanceWindow,
      sourceKind: b.sourceKind,
      sourceId: b.sourceId ?? null,
      manualItems: b.manualItems ?? [],
      scheduleRule: b.scheduleRule ?? {},
      weight: b.weight ?? 1,
      isIntermission: b.isIntermission ?? false,
    }));

    const built = await this.buildScheduleSnapshotForBlocks(
      { channelKind, branding, visibility },
      actor,
      blockRows,
    );

    await this.db.transaction(async (tx) => {
      await tx.insert(schema.feyloreChannels).values({
        id,
        slug,
        ownerUserId: actor.id,
        clubId: visibility === "club" ? (input.clubId ?? null) : null,
        name: input.name,
        callsign: input.callsign?.trim().toUpperCase() || null,
        channelNumber: input.channelNumber ?? null,
        description: input.description ?? null,
        visibility,
        channelKind,
        timezone,
        epochAt,
        currentRevision: 1,
        enabled: true,
        brandingJson: branding as unknown as Record<string, unknown>,
        chatSettingsJson: chatSettings as unknown as Record<string, unknown>,
      });

      if (blockRows.length > 0) {
        await tx.insert(schema.feyloreChannelBlocks).values(
          blockRows.map((b) => ({
            id: b.id,
            channelId: id,
            sortOrder: b.sortOrder,
            name: b.name,
            blockKind: b.blockKind,
            playbackOrder: b.playbackOrder,
            repeatAvoidanceWindow: b.repeatAvoidanceWindow,
            sourceKind: b.sourceKind,
            sourceId: b.sourceId,
            manualItemsJson: b.manualItems as unknown as Array<
              Record<string, unknown>
            >,
            scheduleRuleJson: b.scheduleRule as unknown as Record<
              string,
              unknown
            >,
            weight: b.weight,
            isIntermission: b.isIntermission,
          })),
        );
      }

      await tx.insert(schema.feyloreChannelScheduleRevisions).values({
        id: generateId(),
        channelId: id,
        revisionNumber: 1,
        effectiveAt: epochAt,
        epochAt,
        timezone,
        seed: `${id}:rev1`,
        snapshotJson: built.snapshot as unknown as Record<string, unknown>,
        accessibilityWarningsJson: built.accessibilityWarnings,
      });

      // Auto-follow own channel
      await tx.insert(schema.feyloreChannelFollowers).values({
        userId: actor.id,
        channelId: id,
      });
    });

    await this.syncChannelSearchIndex(id);
    return this.getStudioDetail(slug, actor);
  }

  async updateChannel(
    slugOrId: string,
    actor: AuthUser,
    input: Partial<{
      name: string;
      callsign: string;
      channelNumber: number | null;
      description: string;
      visibility: FeyloreChannelVisibility;
      clubId: string | null;
      channelKind: FeyloreChannelKind;
      timezone: string;
      enabled: boolean;
      branding: FeyloreChannelBranding;
      chatSettings: FeyloreChannelChatSettings;
    }>,
  ): Promise<FeyloreChannelStudioDetail> {
    const channel = await this.requireChannelEdit(slugOrId, actor);

    if (
      input.visibility === "instance" &&
      channel.visibility !== "instance" &&
      !actor.roleNames.includes("admin") &&
      !actor.roleNames.includes("curator") &&
      !actor.permissions.has(PERMISSIONS.SHELF_PUBLISH)
    ) {
      throw new ForbiddenError(
        "Publishing an instance-wide channel requires curator or publish permissions",
      );
    }

    const nextVisibility =
      input.visibility ?? (channel.visibility as FeyloreChannelVisibility);
    const nextBranding = input.branding
      ? normalizeBranding({
          ...normalizeBranding(channel.brandingJson),
          ...input.branding,
        })
      : normalizeBranding(channel.brandingJson);
    const nextChat = input.chatSettings
      ? normalizeChatSettings({
          ...normalizeChatSettings(channel.chatSettingsJson),
          ...input.chatSettings,
        })
      : normalizeChatSettings(channel.chatSettingsJson);

    await this.db
      .update(schema.feyloreChannels)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.callsign !== undefined
          ? { callsign: input.callsign.trim().toUpperCase() || null }
          : {}),
        ...(input.channelNumber !== undefined
          ? { channelNumber: input.channelNumber }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description || null }
          : {}),
        visibility: nextVisibility,
        ...(input.clubId !== undefined || nextVisibility !== "club"
          ? {
              clubId:
                nextVisibility === "club"
                  ? (input.clubId ?? channel.clubId)
                  : null,
            }
          : {}),
        ...(input.channelKind !== undefined
          ? { channelKind: input.channelKind }
          : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        brandingJson: nextBranding as unknown as Record<string, unknown>,
        chatSettingsJson: nextChat as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(schema.feyloreChannels.id, channel.id));

    if (input.chatSettings) {
      this.realtime.broadcast(channel.id, {
        type: "chat_settings",
        enabled: nextChat.enabled,
        slowModeSeconds: nextChat.slowModeSeconds,
      });
    }

    // If channelKind changed, rebuild next schedule revision at slot boundary
    if (input.channelKind && input.channelKind !== channel.channelKind) {
      const existingBlocks = await this.db
        .select()
        .from(schema.feyloreChannelBlocks)
        .where(eq(schema.feyloreChannelBlocks.channelId, channel.id))
        .orderBy(asc(schema.feyloreChannelBlocks.sortOrder));
      await this.replaceBlocks(channel.slug, actor, {
        blocks: existingBlocks.map((b) => ({
          id: b.id,
          name: b.name,
          blockKind: b.blockKind as FeyloreBlockKind,
          playbackOrder: b.playbackOrder as FeylorePlaybackOrder,
          repeatAvoidanceWindow: b.repeatAvoidanceWindow,
          sourceKind: b.sourceKind as FeyloreBlockSourceKind,
          sourceId: b.sourceId,
          manualItems: (b.manualItemsJson ??
            []) as FeyloreChannelManualItemInput[],
          scheduleRule: (b.scheduleRuleJson ?? {}) as FeyloreBlockScheduleRule,
          weight: b.weight,
          isIntermission: b.isIntermission,
        })),
        immediateEffective: false,
      });
    }

    await this.syncChannelSearchIndex(channel.id);
    return this.getStudioDetail(channel.slug, actor);
  }

  async deleteChannel(slugOrId: string, actor: AuthUser): Promise<void> {
    const channel = await this.requireChannelEdit(slugOrId, actor);
    await this.db
      .delete(schema.feyloreChannels)
      .where(eq(schema.feyloreChannels.id, channel.id));
    this.dynamicCheckCache.delete(channel.id);
    if (this.search) {
      await this.search
        .remove("feylore_channel", channel.id)
        .catch(() => undefined);
    }
  }

  async replaceBlocks(
    slugOrId: string,
    actor: AuthUser,
    input: {
      blocks: UpsertChannelBlockInput[];
      immediateEffective: boolean;
    },
  ): Promise<FeyloreChannelStudioDetail> {
    const channel = await this.requireChannelEdit(slugOrId, actor);
    const ownerUser = await this.loadOwnerAuthUser(channel.ownerUserId);
    const branding = normalizeBranding(channel.brandingJson);

    const blockRows = input.blocks.map((b, idx) => ({
      id: b.id ?? generateId(),
      sortOrder: idx,
      name: b.name,
      blockKind: b.blockKind,
      playbackOrder: b.playbackOrder,
      repeatAvoidanceWindow: b.repeatAvoidanceWindow,
      sourceKind: b.sourceKind,
      sourceId: b.sourceId ?? null,
      manualItems: b.manualItems ?? [],
      scheduleRule: b.scheduleRule ?? {},
      weight: b.weight ?? 1,
      isIntermission: b.isIntermission ?? false,
    }));

    const built = await this.buildScheduleSnapshotForBlocks(
      {
        channelKind: channel.channelKind as FeyloreChannelKind,
        branding,
        visibility: channel.visibility as FeyloreChannelVisibility,
      },
      ownerUser,
      blockRows,
    );

    const nowMs = Date.now();
    const existingRevs = await this.loadChannelRevisions(channel, nowMs);
    let effectiveAtMs = nowMs;
    if (!input.immediateEffective && existingRevs.length > 0) {
      const currentSlots = resolveAuthoritativeTimeline({
        channelId: channel.id,
        epochAtMs: channel.epochAt.getTime(),
        timezone: channel.timezone,
        revisions: existingRevs,
        windowStartMs: nowMs,
        windowEndMs: nowMs + 1000,
      });
      const currentSlot = currentSlots[0];
      // If currently playing a real programmed item (not an empty Stand By / Intermission card),
      // schedule the new revision strictly at the end of the currently playing item!
      if (currentSlot && !currentSlot.isIntermission) {
        effectiveAtMs = Math.max(nowMs, currentSlot.endsAtMs);
      }
    }

    await this.db.transaction(async (tx) => {
      await tx
        .delete(schema.feyloreChannelBlocks)
        .where(eq(schema.feyloreChannelBlocks.channelId, channel.id));
      if (blockRows.length > 0) {
        await tx.insert(schema.feyloreChannelBlocks).values(
          blockRows.map((b) => ({
            id: b.id,
            channelId: channel.id,
            sortOrder: b.sortOrder,
            name: b.name,
            blockKind: b.blockKind,
            playbackOrder: b.playbackOrder,
            repeatAvoidanceWindow: b.repeatAvoidanceWindow,
            sourceKind: b.sourceKind,
            sourceId: b.sourceId,
            manualItemsJson: b.manualItems as unknown as Array<
              Record<string, unknown>
            >,
            scheduleRuleJson: b.scheduleRule as unknown as Record<
              string,
              unknown
            >,
            weight: b.weight,
            isIntermission: b.isIntermission,
          })),
        );
      }
    });

    const revNum = await this.commitSnapshotAtBoundary(
      channel.id,
      built.snapshot,
      new Date(effectiveAtMs),
      built.accessibilityWarnings,
    );
    this.dynamicCheckCache.set(channel.id, {
      checkedAt: nowMs,
      fingerprint: built.fingerprint,
    });

    if (revNum !== null) {
      this.realtime.broadcast(channel.id, {
        type: "schedule_revision",
        revisionNumber: revNum,
      });
    }

    return this.getStudioDetail(channel.slug, actor);
  }

  async setManualOverride(
    slugOrId: string,
    actor: AuthUser,
    input: {
      workType: FeyloreChannelWorkType;
      workId: string;
      durationMinutes?: number;
    } | null,
  ): Promise<FeyloreChannelStudioDetail> {
    const channel = await this.requireChannelEdit(slugOrId, actor);
    if (!input) {
      await this.db
        .update(schema.feyloreChannels)
        .set({ manualOverrideJson: null, updatedAt: new Date() })
        .where(eq(schema.feyloreChannels.id, channel.id));
      this.realtime.broadcast(channel.id, {
        type: "schedule_revision",
        revisionNumber: channel.currentRevision,
      });
      return this.getStudioDetail(channel.slug, actor);
    }

    const ownerUser = await this.loadOwnerAuthUser(channel.ownerUserId);
    const { item } = await this.resolveProgramItemForOwner(
      ownerUser,
      {
        workType: input.workType,
        workId: input.workId,
        maxDurationSeconds: input.durationMinutes
          ? input.durationMinutes * 60
          : undefined,
      },
      input.durationMinutes ?? 60,
    );
    if (!item) {
      throw new ValidationError(
        "Selected media item is unavailable or outside your library",
      );
    }

    const nowMs = Date.now();
    const durSec = input.durationMinutes
      ? input.durationMinutes * 60
      : item.durationSeconds;
    const overridePayload: ManualOverrideSnapshot = {
      workType: item.workType,
      workId: item.workId,
      title: item.title,
      subtitle: item.subtitle,
      mediaKind: item.mediaKind,
      artworkUrl: item.artworkUrl,
      representationId: item.representationId,
      startedAtMs: nowMs,
      endsAtMs: nowMs + durSec * 1000,
    };

    await this.db
      .update(schema.feyloreChannels)
      .set({
        manualOverrideJson: overridePayload as unknown as Record<
          string,
          unknown
        >,
        updatedAt: new Date(),
      })
      .where(eq(schema.feyloreChannels.id, channel.id));

    this.realtime.broadcast(channel.id, {
      type: "schedule_revision",
      revisionNumber: channel.currentRevision,
    });
    return this.getStudioDetail(channel.slug, actor);
  }

  // --- Listing, Collective Guide & Tune-In ---

  private async listVisibleChannelRows(
    viewer: AuthUser,
    scope: "discover" | "following" | "mine" | "all_visible",
    clubIdFilter?: string,
  ): Promise<(typeof schema.feyloreChannels.$inferSelect)[]> {
    const [memberRows, clubRows, followerRows] = await Promise.all([
      this.db
        .select({ channelId: schema.feyloreChannelMembers.channelId })
        .from(schema.feyloreChannelMembers)
        .where(eq(schema.feyloreChannelMembers.userId, viewer.id)),
      this.db
        .select({ clubId: schema.clubMembers.clubId })
        .from(schema.clubMembers)
        .where(eq(schema.clubMembers.userId, viewer.id)),
      this.db
        .select({ channelId: schema.feyloreChannelFollowers.channelId })
        .from(schema.feyloreChannelFollowers)
        .where(eq(schema.feyloreChannelFollowers.userId, viewer.id)),
    ]);

    const memberChannelIds = memberRows.map((r) => r.channelId);
    const myClubIds = clubRows.map((r) => r.clubId);
    const followedIds = new Set(followerRows.map((r) => r.channelId));

    const accessClauses = [
      eq(schema.feyloreChannels.ownerUserId, viewer.id),
      eq(schema.feyloreChannels.visibility, "instance"),
    ];
    if (memberChannelIds.length > 0) {
      accessClauses.push(inArray(schema.feyloreChannels.id, memberChannelIds));
    }
    if (myClubIds.length > 0) {
      accessClauses.push(
        and(
          eq(schema.feyloreChannels.visibility, "club"),
          inArray(schema.feyloreChannels.clubId, myClubIds),
        )!,
      );
    }

    const baseWhere = viewer.roleNames.includes("admin")
      ? undefined
      : or(...accessClauses);

    const rows = await this.db
      .select()
      .from(schema.feyloreChannels)
      .where(
        and(
          baseWhere,
          clubIdFilter
            ? eq(schema.feyloreChannels.clubId, clubIdFilter)
            : undefined,
        ),
      )
      .orderBy(
        sql`${schema.feyloreChannels.channelNumber} ASC NULLS LAST`,
        asc(schema.feyloreChannels.name),
      );

    if (scope === "mine") {
      return rows.filter((r) => r.ownerUserId === viewer.id);
    }
    if (scope === "following") {
      return rows.filter((r) => followedIds.has(r.id));
    }
    return rows;
  }

  async listChannels(
    viewer: AuthUser,
    options: {
      scope?: "discover" | "following" | "mine" | "all_visible";
      clubId?: string;
      q?: string;
      channelKind?: FeyloreChannelKind;
    } = {},
  ): Promise<FeyloreChannelPublic[]> {
    let rows = await this.listVisibleChannelRows(
      viewer,
      options.scope ?? "discover",
      options.clubId,
    );
    if (options.channelKind) {
      rows = rows.filter((r) => r.channelKind === options.channelKind);
    }
    if (options.q) {
      const lower = options.q.toLowerCase();
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(lower) ||
          (r.callsign ?? "").toLowerCase().includes(lower) ||
          (r.description ?? "").toLowerCase().includes(lower),
      );
    }
    return this.hydrateChannelsPublic(rows, viewer);
  }

  private async hydrateChannelsPublic(
    rows: (typeof schema.feyloreChannels.$inferSelect)[],
    viewer: AuthUser,
    nowMs = Date.now(),
  ): Promise<FeyloreChannelPublic[]> {
    if (rows.length === 0) return [];
    const channelIds = rows.map((r) => r.id);
    const ownerIds = Array.from(new Set(rows.map((r) => r.ownerUserId)));

    const [followers, favoriteIds, owners, allRevs, modMemberships] =
      await Promise.all([
        this.db
          .select()
          .from(schema.feyloreChannelFollowers)
          .where(
            and(
              eq(schema.feyloreChannelFollowers.userId, viewer.id),
              inArray(schema.feyloreChannelFollowers.channelId, channelIds),
            ),
          ),
        this.userState.favoriteIds(viewer.id, "feylore_channel"),
        this.db
          .select({
            id: schema.users.id,
            displayName: schema.users.displayName,
          })
          .from(schema.users)
          .where(inArray(schema.users.id, ownerIds)),
        this.db
          .select()
          .from(schema.feyloreChannelScheduleRevisions)
          .where(
            inArray(
              schema.feyloreChannelScheduleRevisions.channelId,
              channelIds,
            ),
          )
          .orderBy(asc(schema.feyloreChannelScheduleRevisions.revisionNumber)),
        this.db
          .select()
          .from(schema.feyloreChannelMembers)
          .where(
            and(
              eq(schema.feyloreChannelMembers.userId, viewer.id),
              inArray(schema.feyloreChannelMembers.channelId, channelIds),
            ),
          ),
      ]);

    const followMap = new Map(followers.map((f) => [f.channelId, f]));
    const ownerNameMap = new Map(owners.map((o) => [o.id, o.displayName]));
    const modSet = new Set(
      modMemberships
        .filter((m) => m.role === "moderator")
        .map((m) => m.channelId),
    );
    const revsByChannel = new Map<string, RevisionTimelineEntry[]>();
    for (const r of allRevs) {
      const list = revsByChannel.get(r.channelId) ?? [];
      list.push({
        revisionNumber: r.revisionNumber,
        effectiveAtMs: r.effectiveAt.getTime(),
        snapshot: r.snapshotJson as unknown as ChannelScheduleSnapshot,
      });
      revsByChannel.set(r.channelId, list);
    }

    // Solve short Now/Next window across all channels in pure CPU, then batch-check media permissions once!
    const rawWindows = new Map<string, AuthoritativeResolvedSlot[]>();
    const refsToAuthorize: Array<{
      workType: FeyloreChannelWorkType;
      workId: string;
    }> = [];

    for (const ch of rows) {
      const slots = resolveAuthoritativeTimeline({
        channelId: ch.id,
        epochAtMs: ch.epochAt.getTime(),
        timezone: ch.timezone,
        revisions: revsByChannel.get(ch.id) ?? [],
        manualOverride: ch.manualOverrideJson as ManualOverrideSnapshot | null,
        windowStartMs: nowMs,
        windowEndMs: nowMs + 6 * 3600_000,
      }).slice(0, 3);
      rawWindows.set(ch.id, slots);
      for (const s of slots) {
        if (s.workType && s.workId) {
          refsToAuthorize.push({ workType: s.workType, workId: s.workId });
        }
      }
    }

    const authorizedKeys = await this.batchAuthorizedWorkKeysForViewer(
      viewer,
      refsToAuthorize,
    );

    return rows.map((ch) => {
      const branding = normalizeBranding(ch.brandingJson);
      const chatSettings = normalizeChatSettings(ch.chatSettingsJson);
      const slots = rawWindows.get(ch.id) ?? [];
      const nowSlot = slots[0]
        ? this.projectSlotForViewer(slots[0], authorizedKeys, branding)
        : null;
      const nextSlot = slots[1]
        ? this.projectSlotForViewer(slots[1], authorizedKeys, branding)
        : null;
      const follow = followMap.get(ch.id);
      const canEdit = this.canUserEditChannel(ch, viewer);
      const canModerate = canEdit || modSet.has(ch.id);

      return {
        id: ch.id,
        slug: ch.slug,
        ownerUserId: ch.ownerUserId,
        ownerDisplayName: ownerNameMap.get(ch.ownerUserId),
        clubId: ch.clubId ?? null,
        name: ch.name,
        callsign: ch.callsign ?? null,
        channelNumber: ch.channelNumber ?? null,
        description: ch.description ?? null,
        visibility: ch.visibility as FeyloreChannelVisibility,
        channelKind: ch.channelKind as FeyloreChannelKind,
        timezone: ch.timezone,
        epochAt: ch.epochAt.toISOString(),
        currentRevision: ch.currentRevision,
        enabled: ch.enabled,
        branding,
        chatSettings,
        following: Boolean(follow),
        favorite: favoriteIds.has(ch.id),
        canEdit,
        canModerate,
        viewerCount: this.realtime.getViewerCount(ch.id),
        nowPlaying: nowSlot,
        whatsNext: nextSlot,
        createdAt: ch.createdAt.toISOString(),
        updatedAt: ch.updatedAt.toISOString(),
      };
    });
  }

  async getChannelPublic(
    slugOrId: string,
    viewer: AuthUser,
  ): Promise<FeyloreChannelPublic> {
    const ch = await this.requireChannelView(slugOrId, viewer);
    // Ensure dynamic source boundary check runs for this channel
    await this.loadChannelRevisions(ch);
    const [hydrated] = await this.hydrateChannelsPublic([ch], viewer);
    return hydrated!;
  }

  async getCollectiveGuide(
    viewer: AuthUser,
    query: {
      start?: string;
      end?: string;
      scope?: "all_visible" | "following" | "mine";
      channelKind?: FeyloreChannelKind;
    } = {},
  ): Promise<{
    windowStart: string;
    windowEnd: string;
    serverNow: string;
    channels: Array<{
      channel: FeyloreChannelPublic;
      slots: FeyloreChannelSlotPublic[];
    }>;
  }> {
    const nowMs = Date.now();
    const defaultStartMs = Math.floor(nowMs / (30 * 60_000)) * (30 * 60_000);
    const startMs = query.start ? Date.parse(query.start) : defaultStartMs;
    const endMs = query.end ? Date.parse(query.end) : startMs + 4 * 3600_000;
    const clampedEndMs = Math.min(endMs, startMs + 24 * 3600_000);

    let rows = await this.listVisibleChannelRows(
      viewer,
      query.scope ?? "all_visible",
    );
    rows = rows.filter((r) => r.enabled);
    if (query.channelKind) {
      rows = rows.filter((r) => r.channelKind === query.channelKind);
    }

    if (rows.length === 0) {
      return {
        windowStart: new Date(startMs).toISOString(),
        windowEnd: new Date(clampedEndMs).toISOString(),
        serverNow: new Date(nowMs).toISOString(),
        channels: [],
      };
    }

    const [publicChannels, allRevs] = await Promise.all([
      this.hydrateChannelsPublic(rows, viewer, nowMs),
      this.db
        .select()
        .from(schema.feyloreChannelScheduleRevisions)
        .where(
          inArray(
            schema.feyloreChannelScheduleRevisions.channelId,
            rows.map((r) => r.id),
          ),
        )
        .orderBy(asc(schema.feyloreChannelScheduleRevisions.revisionNumber)),
    ]);

    const revsByChannel = new Map<string, RevisionTimelineEntry[]>();
    for (const r of allRevs) {
      const list = revsByChannel.get(r.channelId) ?? [];
      list.push({
        revisionNumber: r.revisionNumber,
        effectiveAtMs: r.effectiveAt.getTime(),
        snapshot: r.snapshotJson as unknown as ChannelScheduleSnapshot,
      });
      revsByChannel.set(r.channelId, list);
    }

    const rawSlotsByChannel = new Map<string, AuthoritativeResolvedSlot[]>();
    const refsToAuthorize: Array<{
      workType: FeyloreChannelWorkType;
      workId: string;
    }> = [];

    for (const row of rows) {
      const slots = resolveAuthoritativeTimeline({
        channelId: row.id,
        epochAtMs: row.epochAt.getTime(),
        timezone: row.timezone,
        revisions: revsByChannel.get(row.id) ?? [],
        manualOverride: row.manualOverrideJson as ManualOverrideSnapshot | null,
        windowStartMs: startMs,
        windowEndMs: clampedEndMs,
      });
      rawSlotsByChannel.set(row.id, slots);
      for (const s of slots) {
        if (s.workType && s.workId) {
          refsToAuthorize.push({ workType: s.workType, workId: s.workId });
        }
      }
    }

    const authorizedKeys = await this.batchAuthorizedWorkKeysForViewer(
      viewer,
      refsToAuthorize,
    );

    const pubMap = new Map(publicChannels.map((c) => [c.id, c]));
    return {
      windowStart: new Date(startMs).toISOString(),
      windowEnd: new Date(clampedEndMs).toISOString(),
      serverNow: new Date(nowMs).toISOString(),
      channels: rows.map((row) => {
        const pub = pubMap.get(row.id)!;
        const slots = (rawSlotsByChannel.get(row.id) ?? []).map((s) =>
          this.projectSlotForViewer(s, authorizedKeys, pub.branding),
        );
        return { channel: pub, slots };
      }),
    };
  }

  private async buildAuthorizedPlaybackManifest(
    viewer: AuthUser,
    slot: AuthoritativeResolvedSlot,
  ): Promise<PlaybackManifest | null> {
    if (slot.isIntermission || !slot.workType || !slot.workId) return null;

    try {
      if (slot.workType === "live_tv_channel") {
        return await this.liveTv.getPlaybackManifest(slot.workId, viewer.id);
      }

      if (slot.representationId) {
        const manifest = await this.playback.getPlaybackManifest(
          viewer.id,
          slot.representationId,
        );
        return {
          ...manifest,
          sessionMode: "ephemeral",
        };
      }

      if (slot.workType === "podcast_episode") {
        const ep = await this.db.query.podcastEpisodes.findFirst({
          where: eq(schema.podcastEpisodes.id, slot.workId),
        });
        if (!ep) return null;
        return {
          subject: { type: "podcast_episode", id: ep.id },
          representationId: ep.id,
          title: slot.title,
          subtitle: slot.subtitle ?? undefined,
          artworkUrl: slot.artworkUrl ?? undefined,
          mediaKind: "audio",
          sources: [
            {
              fileId: ep.id,
              url: `/api/v1/podcasts/episodes/${ep.id}/stream`,
              mimeType: ep.enclosureMime ?? "audio/mpeg",
              durationSeconds: slot.durationSeconds,
            },
          ],
          sessionMode: "ephemeral",
        };
      }
    } catch {
      return null;
    }

    return null;
  }

  async tuneIn(
    slugOrId: string,
    viewer: AuthUser,
    atNowMs = Date.now(),
  ): Promise<FeyloreChannelTuneInResponse> {
    const channel = await this.requireChannelView(slugOrId, viewer);
    const branding = normalizeBranding(channel.brandingJson);
    const revisions = await this.loadChannelRevisions(channel, atNowMs);

    const rawSlots = resolveAuthoritativeTimeline({
      channelId: channel.id,
      epochAtMs: channel.epochAt.getTime(),
      timezone: channel.timezone,
      revisions,
      manualOverride:
        channel.manualOverrideJson as ManualOverrideSnapshot | null,
      windowStartMs: atNowMs,
      windowEndMs: atNowMs + 12 * 3600_000,
    }).slice(0, 12);

    const refs = rawSlots
      .filter(
        (
          s,
        ): s is AuthoritativeResolvedSlot & {
          workType: FeyloreChannelWorkType;
          workId: string;
        } => Boolean(s.workType && s.workId),
      )
      .map((s) => ({ workType: s.workType, workId: s.workId }));
    const authorizedKeys = await this.batchAuthorizedWorkKeysForViewer(
      viewer,
      refs,
    );

    const projected = rawSlots.map((s) =>
      this.projectSlotForViewer(s, authorizedKeys, branding),
    );
    const currentRaw = rawSlots[0] ?? null;
    const currentProjected = projected[0] ?? null;

    let playbackManifest: PlaybackManifest | null = null;
    if (
      currentRaw &&
      currentProjected &&
      currentProjected.authorized &&
      !currentProjected.isIntermission
    ) {
      playbackManifest = await this.buildAuthorizedPlaybackManifest(
        viewer,
        currentRaw,
      );
    }

    const activeAnnouncements = await this.listActiveAnnouncements(
      channel.id,
      atNowMs,
    );

    return {
      serverNow: new Date(atNowMs).toISOString(),
      serverNowMs: atNowMs,
      revisionNumber: channel.currentRevision,
      viewerCount: this.realtime.getViewerCount(channel.id),
      nowPlaying:
        currentRaw && currentProjected
          ? {
              ...currentProjected,
              itemStartedAtMs: currentRaw.startsAtMs,
              offsetSeconds: Math.max(
                0,
                Math.floor((atNowMs - currentRaw.startsAtMs) / 1000),
              ),
              remainingSeconds: Math.max(
                0,
                Math.ceil((currentRaw.endsAtMs - atNowMs) / 1000),
              ),
              playbackManifest,
            }
          : null,
      whatsNext: projected[1] ?? null,
      upcoming: projected.slice(1, 10),
      activeAnnouncements,
    };
  }

  async getStudioDetail(
    slugOrId: string,
    actor: AuthUser,
  ): Promise<FeyloreChannelStudioDetail> {
    const channel = await this.requireChannelEdit(slugOrId, actor);
    const [pub, blockRows, memberRows, announcementRows] = await Promise.all([
      this.getChannelPublic(channel.slug, actor),
      this.db
        .select()
        .from(schema.feyloreChannelBlocks)
        .where(eq(schema.feyloreChannelBlocks.channelId, channel.id))
        .orderBy(asc(schema.feyloreChannelBlocks.sortOrder)),
      this.db
        .select({
          member: schema.feyloreChannelMembers,
          displayName: schema.users.displayName,
          discriminator: schema.users.discriminator,
          profileHandle: schema.users.profileHandle,
        })
        .from(schema.feyloreChannelMembers)
        .innerJoin(
          schema.users,
          eq(schema.users.id, schema.feyloreChannelMembers.userId),
        )
        .where(eq(schema.feyloreChannelMembers.channelId, channel.id))
        .orderBy(asc(schema.users.displayName)),
      this.db
        .select()
        .from(schema.feyloreChannelAnnouncements)
        .where(eq(schema.feyloreChannelAnnouncements.channelId, channel.id))
        .orderBy(desc(schema.feyloreChannelAnnouncements.createdAt)),
    ]);

    const ownerUser = await this.loadOwnerAuthUser(channel.ownerUserId);
    const blocks = blockRows.map((b) => ({
      id: b.id,
      sortOrder: b.sortOrder,
      name: b.name,
      blockKind: b.blockKind as FeyloreBlockKind,
      playbackOrder: b.playbackOrder as FeylorePlaybackOrder,
      repeatAvoidanceWindow: b.repeatAvoidanceWindow,
      sourceKind: b.sourceKind as FeyloreBlockSourceKind,
      sourceId: b.sourceId ?? null,
      manualItems: (b.manualItemsJson ?? []) as FeyloreChannelManualItemInput[],
      scheduleRule: (b.scheduleRuleJson ?? {}) as FeyloreBlockScheduleRule,
      weight: b.weight,
      isIntermission: b.isIntermission,
    }));

    const built = await this.buildScheduleSnapshotForBlocks(
      {
        channelKind: channel.channelKind as FeyloreChannelKind,
        branding: pub.branding,
        visibility: channel.visibility as FeyloreChannelVisibility,
      },
      ownerUser,
      blocks,
    );

    const nowMs = Date.now();
    const scheduleConflicts = detectScheduleConflicts(
      built.snapshot.blocks,
      channel.timezone,
      nowMs,
      nowMs + 7 * 24 * 3600_000,
    );

    return {
      ...pub,
      blocks,
      accessibilityWarnings: built.accessibilityWarnings,
      scheduleConflicts,
      members: memberRows.map((r) => ({
        userId: r.member.userId,
        displayName: r.displayName,
        discriminator: r.discriminator,
        profileHandle: r.profileHandle,
        role:
          r.member.role === "moderator"
            ? ("moderator" as const)
            : ("viewer" as const),
        mutedUntil: r.member.mutedUntil?.toISOString() ?? null,
      })),
      announcements: announcementRows.map((a) => ({
        id: a.id,
        kind: a.kind as "pinned" | "scheduled" | "repeating" | "ticker",
        message: a.message,
        startsAt: a.startsAt?.toISOString() ?? null,
        endsAt: a.endsAt?.toISOString() ?? null,
        repeatIntervalMinutes: a.repeatIntervalMinutes ?? null,
        active: a.active,
      })),
    };
  }

  // --- Follow, Favorite, Members, Announcements & Moderated Live Chat ---

  async setFollowState(
    slugOrId: string,
    viewer: AuthUser,
    input: { following?: boolean; favorite?: boolean },
  ): Promise<{ following: boolean; favorite: boolean }> {
    const channel = await this.requireChannelView(slugOrId, viewer);
    const existing = await this.db.query.feyloreChannelFollowers.findFirst({
      where: and(
        eq(schema.feyloreChannelFollowers.userId, viewer.id),
        eq(schema.feyloreChannelFollowers.channelId, channel.id),
      ),
    });

    const currentFavorite = await this.userState.getFavorite(
      viewer.id,
      "feylore_channel",
      channel.id,
    );
    const nextFollowing =
      input.following ?? (input.favorite ? true : Boolean(existing));
    if (!nextFollowing) {
      await this.db
        .delete(schema.feyloreChannelFollowers)
        .where(
          and(
            eq(schema.feyloreChannelFollowers.userId, viewer.id),
            eq(schema.feyloreChannelFollowers.channelId, channel.id),
          ),
        );
      if (currentFavorite) {
        await this.userState.setFavorite(
          viewer.id,
          "feylore_channel",
          channel.id,
          false,
        );
      }
      return { following: false, favorite: false };
    }

    const nextFavorite = input.favorite ?? currentFavorite;
    if (!existing) {
      await this.db.insert(schema.feyloreChannelFollowers).values({
        userId: viewer.id,
        channelId: channel.id,
      });
    }
    if (nextFavorite !== currentFavorite) {
      await this.userState.setFavorite(
        viewer.id,
        "feylore_channel",
        channel.id,
        nextFavorite,
      );
    }
    return { following: true, favorite: nextFavorite };
  }

  async upsertMember(
    slugOrId: string,
    actor: AuthUser,
    input: { userId: string; role: "viewer" | "moderator" },
  ): Promise<void> {
    const channel = await this.requireChannelEdit(slugOrId, actor);
    await this.db
      .insert(schema.feyloreChannelMembers)
      .values({
        channelId: channel.id,
        userId: input.userId,
        role: input.role,
      })
      .onConflictDoUpdate({
        target: [
          schema.feyloreChannelMembers.channelId,
          schema.feyloreChannelMembers.userId,
        ],
        set: { role: input.role },
      });
  }

  async removeMember(
    slugOrId: string,
    actor: AuthUser,
    targetUserId: string,
  ): Promise<void> {
    const channel = await this.requireChannelEdit(slugOrId, actor);
    await this.db
      .delete(schema.feyloreChannelMembers)
      .where(
        and(
          eq(schema.feyloreChannelMembers.channelId, channel.id),
          eq(schema.feyloreChannelMembers.userId, targetUserId),
        ),
      );
  }

  async createAnnouncement(
    slugOrId: string,
    actor: AuthUser,
    input: {
      kind: "pinned" | "scheduled" | "repeating" | "ticker";
      message: string;
      startsAt?: string | null;
      endsAt?: string | null;
      repeatIntervalMinutes?: number | null;
    },
  ) {
    const channel = await this.requireChannelView(slugOrId, actor);
    if (!(await this.canUserModerateChannel(channel, actor))) {
      throw new ForbiddenError(
        "Only channel owners and moderators can post announcements",
      );
    }

    const id = generateId();
    await this.db.insert(schema.feyloreChannelAnnouncements).values({
      id,
      channelId: channel.id,
      createdByUserId: actor.id,
      kind: input.kind,
      message: input.message,
      startsAt: input.startsAt ? new Date(input.startsAt) : null,
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
      repeatIntervalMinutes: input.repeatIntervalMinutes ?? null,
      active: true,
    });

    this.realtime.broadcast(channel.id, {
      type: "announcement",
      announcement: { id, kind: input.kind, message: input.message },
    });
    return { id };
  }

  async deleteAnnouncement(
    slugOrId: string,
    announcementId: string,
    actor: AuthUser,
  ): Promise<void> {
    const channel = await this.requireChannelView(slugOrId, actor);
    if (!(await this.canUserModerateChannel(channel, actor))) {
      throw new ForbiddenError("Moderator permission required");
    }
    await this.db
      .delete(schema.feyloreChannelAnnouncements)
      .where(
        and(
          eq(schema.feyloreChannelAnnouncements.id, announcementId),
          eq(schema.feyloreChannelAnnouncements.channelId, channel.id),
        ),
      );
  }

  private async listActiveAnnouncements(channelId: string, nowMs = Date.now()) {
    const rows = await this.db
      .select()
      .from(schema.feyloreChannelAnnouncements)
      .where(
        and(
          eq(schema.feyloreChannelAnnouncements.channelId, channelId),
          eq(schema.feyloreChannelAnnouncements.active, true),
        ),
      )
      .orderBy(desc(schema.feyloreChannelAnnouncements.createdAt))
      .limit(20);

    return rows
      .filter((a) => {
        if (a.startsAt && a.startsAt.getTime() > nowMs) return false;
        if (a.endsAt && a.endsAt.getTime() <= nowMs) return false;
        if (a.kind === "repeating" && a.repeatIntervalMinutes) {
          const anchor = a.startsAt?.getTime() ?? a.createdAt.getTime();
          const intervalMs = a.repeatIntervalMinutes * 60_000;
          const phaseMs = (nowMs - anchor) % intervalMs;
          // Show repeating banner during the first 2 minutes of each interval cycle
          return phaseMs >= 0 && phaseMs <= Math.min(120_000, intervalMs);
        }
        return true;
      })
      .map((a) => ({
        id: a.id,
        kind: a.kind as "pinned" | "scheduled" | "repeating" | "ticker",
        message: a.message,
        startsAt: a.startsAt?.toISOString() ?? null,
        endsAt: a.endsAt?.toISOString() ?? null,
      }));
  }

  async listChatMessages(
    slugOrId: string,
    viewer: AuthUser,
  ): Promise<FeyloreChannelChatMessagePublic[]> {
    const channel = await this.requireChannelView(slugOrId, viewer);
    const chatSettings = normalizeChatSettings(channel.chatSettingsJson);
    const rows = await this.db
      .select({
        msg: schema.feyloreChannelMessages,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
      })
      .from(schema.feyloreChannelMessages)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.feyloreChannelMessages.userId),
      )
      .where(
        and(
          eq(schema.feyloreChannelMessages.channelId, channel.id),
          isNull(schema.feyloreChannelMessages.deletedAt),
        ),
      )
      .orderBy(desc(schema.feyloreChannelMessages.createdAt))
      .limit(Math.min(200, chatSettings.historyRetentionCount));

    return rows.reverse().map((r) => ({
      id: r.msg.id,
      channelId: r.msg.channelId,
      userId: r.msg.userId,
      displayName: r.displayName,
      discriminator: r.discriminator,
      profileHandle: r.profileHandle,
      body: r.msg.body,
      createdAt: r.msg.createdAt.toISOString(),
    }));
  }

  async postChatMessage(
    slugOrId: string,
    sender: AuthUser,
    body: string,
  ): Promise<FeyloreChannelChatMessagePublic> {
    const channel = await this.requireChannelView(slugOrId, sender);
    const chatSettings = normalizeChatSettings(channel.chatSettingsJson);
    const canModerate = await this.canUserModerateChannel(channel, sender);

    if (!chatSettings.enabled && !canModerate) {
      throw new ForbiddenError("Chat is currently disabled on this channel");
    }

    if (chatSettings.followersOnly && !canModerate) {
      const follow = await this.db.query.feyloreChannelFollowers.findFirst({
        where: and(
          eq(schema.feyloreChannelFollowers.channelId, channel.id),
          eq(schema.feyloreChannelFollowers.userId, sender.id),
        ),
      });
      if (!follow) {
        throw new ForbiddenError(
          "Only channel followers can send chat messages",
        );
      }
    }

    const memberRow = await this.db.query.feyloreChannelMembers.findFirst({
      where: and(
        eq(schema.feyloreChannelMembers.channelId, channel.id),
        eq(schema.feyloreChannelMembers.userId, sender.id),
      ),
    });
    if (
      !canModerate &&
      memberRow?.mutedUntil &&
      memberRow.mutedUntil.getTime() > Date.now()
    ) {
      throw new ForbiddenError(
        `You are muted in this channel until ${memberRow.mutedUntil.toISOString()}`,
      );
    }

    this.realtime.enforceChatRateLimit(
      channel.id,
      sender.id,
      chatSettings.slowModeSeconds,
      canModerate,
    );

    const id = generateId();
    const now = new Date();
    await this.db.insert(schema.feyloreChannelMessages).values({
      id,
      channelId: channel.id,
      userId: sender.id,
      body,
      createdAt: now,
    });

    // Enforce bounded chat history retention per channel
    const retain = Math.max(10, chatSettings.historyRetentionCount);
    const older = await this.db
      .select({ id: schema.feyloreChannelMessages.id })
      .from(schema.feyloreChannelMessages)
      .where(eq(schema.feyloreChannelMessages.channelId, channel.id))
      .orderBy(desc(schema.feyloreChannelMessages.createdAt))
      .offset(retain)
      .limit(100);
    if (older.length > 0) {
      await this.db.delete(schema.feyloreChannelMessages).where(
        inArray(
          schema.feyloreChannelMessages.id,
          older.map((o) => o.id),
        ),
      );
    }

    const msg: FeyloreChannelChatMessagePublic = {
      id,
      channelId: channel.id,
      userId: sender.id,
      displayName: sender.displayName,
      discriminator: sender.discriminator,
      profileHandle: sender.profileHandle,
      body,
      createdAt: now.toISOString(),
    };
    this.realtime.broadcast(channel.id, { type: "chat_message", message: msg });
    return msg;
  }

  async deleteChatMessage(
    slugOrId: string,
    messageId: string,
    actor: AuthUser,
  ): Promise<void> {
    const channel = await this.requireChannelView(slugOrId, actor);
    const msg = await this.db.query.feyloreChannelMessages.findFirst({
      where: and(
        eq(schema.feyloreChannelMessages.id, messageId),
        eq(schema.feyloreChannelMessages.channelId, channel.id),
      ),
    });
    if (!msg) throw new NotFoundError("Message not found");

    const canModerate = await this.canUserModerateChannel(channel, actor);
    if (!canModerate && msg.userId !== actor.id) {
      throw new ForbiddenError("Cannot delete another viewer's message");
    }

    await this.db
      .update(schema.feyloreChannelMessages)
      .set({
        deletedAt: new Date(),
        deletedByUserId: actor.id,
      })
      .where(eq(schema.feyloreChannelMessages.id, msg.id));

    this.realtime.broadcast(channel.id, {
      type: "chat_deleted",
      messageId: msg.id,
    });
  }

  async muteUserInChannel(
    slugOrId: string,
    targetUserId: string,
    durationMinutes: number,
    actor: AuthUser,
  ): Promise<void> {
    const channel = await this.requireChannelView(slugOrId, actor);
    if (!(await this.canUserModerateChannel(channel, actor))) {
      throw new ForbiddenError("Moderator permission required");
    }
    if (targetUserId === channel.ownerUserId) {
      throw new ForbiddenError("Cannot mute the channel owner");
    }

    const mutedUntil =
      durationMinutes > 0
        ? new Date(Date.now() + durationMinutes * 60_000)
        : null;

    await this.db
      .insert(schema.feyloreChannelMembers)
      .values({
        channelId: channel.id,
        userId: targetUserId,
        role: "viewer",
        mutedUntil,
      })
      .onConflictDoUpdate({
        target: [
          schema.feyloreChannelMembers.channelId,
          schema.feyloreChannelMembers.userId,
        ],
        set: { mutedUntil },
      });
  }

  // --- Search & External IPTV Client Interoperability (M3U8 & XMLTV Export) ---

  private async syncChannelSearchIndex(channelId: string): Promise<void> {
    if (!this.search) return;
    const ch = await this.db.query.feyloreChannels.findFirst({
      where: eq(schema.feyloreChannels.id, channelId),
    });
    if (!ch || !ch.enabled || ch.visibility !== "instance") {
      await this.search
        .remove("feylore_channel", channelId)
        .catch(() => undefined);
      return;
    }
    await this.search
      .upsert({
        entityType: "feylore_channel",
        entityId: ch.id,
        title: ch.callsign ? `${ch.name} (${ch.callsign})` : ch.name,
        body: [ch.slug, ch.description ?? ""].filter(Boolean).join(" "),
      })
      .catch(() => undefined);
  }

  async generateIptvM3uExport(input: {
    viewer: AuthUser;
    baseUrl: string;
    username: string;
    token: string;
  }): Promise<string> {
    const authQuery = `u=${encodeURIComponent(input.username)}&p=${encodeURIComponent(input.token)}`;
    const xmltvUrl = `${input.baseUrl}/api/iptv/xmltv.xml?${authQuery}`;
    const lines: string[] = [`#EXTM3U url-tvg="${xmltvUrl}"`];

    const feyloreChannels = (
      await this.listVisibleChannelRows(input.viewer, "all_visible")
    ).filter((c) => c.enabled);

    for (const ch of feyloreChannels) {
      const tvgId = `feylore-ch-${ch.slug}`;
      const chnoAttr = ch.channelNumber
        ? ` tvg-chno="${ch.channelNumber}"`
        : "";
      const radioAttr = ch.channelKind === "audio" ? ' radio="true"' : "";
      const group =
        ch.channelKind === "audio" ? "Feylore Radio" : "Feylore Channels";
      const safeName = ch.name.replace(/[\r\n,]+/g, " ").trim();
      lines.push(
        `#EXTINF:-1 tvg-id="${tvgId}"${chnoAttr}${radioAttr} group-title="${group}",${safeName}`,
      );
      lines.push(
        `${input.baseUrl}/api/iptv/stream/feylore/${encodeURIComponent(ch.slug)}?${authQuery}`,
      );
    }

    if (input.viewer.permissions.has(PERMISSIONS.TV_READ)) {
      const guide = await this.liveTv.getGuideWindow(
        input.viewer.id,
        { limit: 300 },
        new Set(),
      );
      for (const lch of guide.channels) {
        const tvgId = `feylore-livetv-${lch.id}`;
        const chnoAttr = lch.channelNumber
          ? ` tvg-chno="${lch.channelNumber}"`
          : "";
        const radioAttr = lch.mediaKind === "audio" ? ' radio="true"' : "";
        const group = lch.groupTitle || "Live TV";
        const safeName = lch.name.replace(/[\r\n,]+/g, " ").trim();
        lines.push(
          `#EXTINF:-1 tvg-id="${tvgId}"${chnoAttr}${radioAttr} group-title="${group}",${safeName}`,
        );
        lines.push(
          `${input.baseUrl}/api/iptv/stream/livetv/${encodeURIComponent(lch.id)}?${authQuery}`,
        );
      }
    }

    return `${lines.join("\n")}\n`;
  }

  async generateIptvXmltvExport(viewer: AuthUser): Promise<string> {
    const nowMs = Date.now();
    const startMs = nowMs - 2 * 3600_000;
    const endMs = nowMs + 24 * 3600_000;

    const collective = await this.getCollectiveGuide(viewer, {
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
    });

    const out: string[] = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<tv generator-info-name="Feylore">',
    ];

    for (const { channel } of collective.channels) {
      const id = `feylore-ch-${escapeXml(channel.slug)}`;
      out.push(`  <channel id="${id}">`);
      out.push(`    <display-name>${escapeXml(channel.name)}</display-name>`);
      if (channel.callsign) {
        out.push(
          `    <display-name>${escapeXml(channel.callsign)}</display-name>`,
        );
      }
      out.push("  </channel>");
    }

    let liveGuideChannels: Awaited<
      ReturnType<LiveTvService["getGuideWindow"]>
    >["channels"] = [];
    if (viewer.permissions.has(PERMISSIONS.TV_READ)) {
      const liveGuide = await this.liveTv.getGuideWindow(
        viewer.id,
        {
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
          limit: 300,
        },
        new Set(),
      );
      liveGuideChannels = liveGuide.channels;
      for (const lch of liveGuideChannels) {
        const id = `feylore-livetv-${escapeXml(lch.id)}`;
        out.push(`  <channel id="${id}">`);
        out.push(`    <display-name>${escapeXml(lch.name)}</display-name>`);
        out.push("  </channel>");
      }
    }

    for (const { channel, slots } of collective.channels) {
      const id = `feylore-ch-${escapeXml(channel.slug)}`;
      for (const slot of slots) {
        const startAttr = formatXmltvDate(Date.parse(slot.startsAt));
        const stopAttr = formatXmltvDate(Date.parse(slot.endsAt));
        out.push(
          `  <programme start="${startAttr}" stop="${stopAttr}" channel="${id}">`,
        );
        out.push(`    <title>${escapeXml(slot.title)}</title>`);
        if (slot.subtitle) {
          out.push(`    <desc>${escapeXml(slot.subtitle)}</desc>`);
        }
        out.push(
          `    <category>${escapeXml(slot.blockName || "Programmed")}</category>`,
        );
        out.push("  </programme>");
      }
    }

    for (const lch of liveGuideChannels) {
      const id = `feylore-livetv-${escapeXml(lch.id)}`;
      for (const prog of lch.programs) {
        const startAttr = formatXmltvDate(Date.parse(prog.startsAt));
        const stopAttr = formatXmltvDate(Date.parse(prog.endsAt));
        out.push(
          `  <programme start="${startAttr}" stop="${stopAttr}" channel="${id}">`,
        );
        out.push(`    <title>${escapeXml(prog.title)}</title>`);
        if (prog.description) {
          out.push(`    <desc>${escapeXml(prog.description)}</desc>`);
        }
        if (prog.category) {
          out.push(`    <category>${escapeXml(prog.category)}</category>`);
        }
        out.push("  </programme>");
      }
    }

    out.push("</tv>");
    return `${out.join("\n")}\n`;
  }
}
