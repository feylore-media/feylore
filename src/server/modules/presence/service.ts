import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  DEFAULT_PRESENCE_POLICY,
  DEFAULT_PRESENCE_PREFERENCES,
  PRESENCE_AVAILABILITY_MODES,
  type EffectiveAvailability,
  type PresenceAvailabilityMode,
  type PresenceCustomStatus,
  type PresenceKind,
  type PresenceMetadata,
  type PresencePolicy,
  type PresencePreferences,
  type PresenceSnapshot,
  type PresenceSource,
  type PresenceStartInput,
  type PresenceStatusUpdateInput,
  type PresenceView,
  type SanitizedPresenceSnapshot,
} from "../../../shared/presence.js";
import { generateId } from "../../security/crypto.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import type { ProfileService } from "../users/profile-service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import type {
  PresenceRealtimeHub,
  PresenceSnapshotResolver,
} from "./realtime.js";
import type { RealtimeHub } from "../realtime/hub.js";
import {
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
} from "../settings/user-preference-json.js";

const POLICY_KEY = "presence.policy";
const HEARTBEAT_COALESCE_MS = 2_000;

type PresenceRow = typeof schema.presenceSessions.$inferSelect;

export interface PresenceEligibility {
  policy: PresencePolicy;
  prefs: PresencePreferences;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export function isPausedMetadata(metadata: unknown): boolean {
  if (typeof metadata !== "object" || metadata === null) return false;
  return (metadata as Record<string, unknown>).paused === true;
}

export class PresenceService implements PresenceSnapshotResolver {
  private hub: PresenceRealtimeHub | null = null;
  private unifiedHub: RealtimeHub | null = null;

  constructor(
    private readonly db: Database,
    private readonly profiles: ProfileService,
    private readonly libraryMembership?: LibraryMembershipService,
    private readonly systemSettings?: SystemSettingsService,
  ) {}

  setRealtimeHub(hub: PresenceRealtimeHub): void {
    this.hub = hub;
    hub.setResolver(this);
  }

  setUnifiedRealtimeHub(hub: RealtimeHub): void {
    this.unifiedHub = hub;
  }

  private async notifyUserChanged(
    userId: string,
    reason:
      | "ended"
      | "expired"
      | "privacy"
      | "access_revoked"
      | "module_disabled"
      | "invisible" = "ended",
  ): Promise<void> {
    if (!this.hub && !this.unifiedHub) return;
    if (this.unifiedHub) {
      await this.unifiedHub.publishSignal({
        topic: "presence",
        eventType: "presence.changed",
        entityId: userId,
        meta: { reason },
      });
    } else if (this.hub) {
      await this.hub.publishForUser(userId, reason);
    }
  }

  private computeExpiresAt(
    kind: string,
    metadata: unknown,
    policy: PresencePolicy,
    now: Date,
  ): Date {
    if (kind === "reading") {
      return new Date(now.getTime() + policy.readingDisconnectMinutes * 60_000);
    }
    const graceMin = isPausedMetadata(metadata)
      ? policy.pausedPlaybackGraceMinutes
      : policy.playbackDisconnectMinutes;
    return new Date(now.getTime() + graceMin * 60_000);
  }

  private moduleForWorkType(workType: string): {
    kind: "media" | "feature" | "core";
    id: string;
  } | null {
    switch (workType) {
      case "book":
        return { kind: "media", id: "books" };
      case "comic":
        return { kind: "media", id: "comics" };
      case "audiobook":
        return { kind: "media", id: "audiobooks" };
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
      case "club":
        return { kind: "core", id: "clubs" };
      default:
        return null;
    }
  }

  private async isModuleEnabledForWorkType(workType: string): Promise<boolean> {
    if (!this.systemSettings) return true;
    const mod = this.moduleForWorkType(workType);
    if (!mod) return false;
    if (mod.kind === "core") return true;
    if (mod.kind === "media") {
      const enabled = await this.systemSettings.getEnabledModules();
      return enabled.includes(mod.id as (typeof enabled)[number]);
    }
    const enabledFeature = await this.systemSettings.getEnabledFeatureModules();
    return enabledFeature.includes(mod.id as (typeof enabledFeature)[number]);
  }

  private async hasMembership(
    userId: string,
    targetType: string,
    targetId: string,
  ): Promise<boolean> {
    if (this.libraryMembership) {
      const ids = await this.libraryMembership.accessibleIdsForUser(
        userId,
        targetType,
        [targetId],
      );
      return ids.has(targetId);
    }
    const row = await this.db.query.libraryMemberships.findFirst({
      where: and(
        eq(schema.libraryMemberships.userId, userId),
        eq(schema.libraryMemberships.targetType, targetType),
        eq(schema.libraryMemberships.targetId, targetId),
      ),
      columns: { targetId: true },
    });
    return !!row;
  }

  async canUserAccessWork(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<boolean> {
    if (!(await this.isModuleEnabledForWorkType(workType))) {
      return false;
    }
    try {
      if (workType === "comic") {
        const comic =
          (await this.db.query.comics.findFirst({
            where: eq(schema.comics.id, workId),
          })) ??
          (await this.db.query.comics.findFirst({
            where: eq(schema.comics.slug, workId),
          }));
        return !!comic && this.hasMembership(userId, "comic", comic.id);
      }
      if (workType === "book") {
        const book =
          (await this.db.query.books.findFirst({
            where: eq(schema.books.id, workId),
            columns: { id: true },
          })) ??
          (await this.db.query.books.findFirst({
            where: eq(schema.books.slug, workId),
            columns: { id: true },
          }));
        if (!book) return false;
        if (await this.hasMembership(userId, "book", book.id)) return true;
        const holding = await this.db.query.physicalHoldings.findFirst({
          where: and(
            eq(schema.physicalHoldings.userId, userId),
            eq(schema.physicalHoldings.workType, "book"),
            eq(schema.physicalHoldings.workId, book.id),
          ),
          columns: { id: true },
        });
        return !!holding;
      }
      if (workType === "audiobook") {
        const ab =
          (await this.db.query.audiobooks.findFirst({
            where: eq(schema.audiobooks.id, workId),
            columns: { id: true },
          })) ??
          (await this.db.query.audiobooks.findFirst({
            where: eq(schema.audiobooks.slug, workId),
            columns: { id: true },
          }));
        if (!ab) return false;
        return this.hasMembership(userId, "audiobook", ab.id);
      }
      if (workType === "movie") {
        const movie =
          (await this.db.query.movies.findFirst({
            where: eq(schema.movies.id, workId),
            columns: { id: true },
          })) ??
          (await this.db.query.movies.findFirst({
            where: eq(schema.movies.slug, workId),
            columns: { id: true },
          }));
        if (!movie) return false;
        return this.hasMembership(userId, "movie", movie.id);
      }
      if (workType === "album") {
        const album =
          (await this.db.query.albums.findFirst({
            where: eq(schema.albums.id, workId),
            columns: { id: true },
          })) ??
          (await this.db.query.albums.findFirst({
            where: eq(schema.albums.slug, workId),
            columns: { id: true },
          }));
        if (!album) return false;
        return this.hasMembership(userId, "album", album.id);
      }
      if (workType === "track") {
        const track = await this.db.query.musicTracks.findFirst({
          where: eq(schema.musicTracks.id, workId),
          columns: { id: true, albumId: true },
        });
        if (!track) return false;
        return (
          (await this.hasMembership(userId, "track", track.id)) ||
          this.hasMembership(userId, "album", track.albumId)
        );
      }
      if (workType === "show") {
        const show =
          (await this.db.query.tvShows.findFirst({
            where: eq(schema.tvShows.id, workId),
            columns: { id: true },
          })) ??
          (await this.db.query.tvShows.findFirst({
            where: eq(schema.tvShows.slug, workId),
            columns: { id: true },
          }));
        if (!show) return false;
        return this.hasMembership(userId, "show", show.id);
      }
      if (workType === "tv_episode") {
        const ep = await this.db.query.tvEpisodes.findFirst({
          where: eq(schema.tvEpisodes.id, workId),
          columns: { id: true, showId: true },
        });
        if (!ep) return false;
        return (
          (await this.hasMembership(userId, "tv_episode", ep.id)) ||
          this.hasMembership(userId, "show", ep.showId)
        );
      }
      if (workType === "podcast_episode") {
        const ep = await this.db.query.podcastEpisodes.findFirst({
          where: eq(schema.podcastEpisodes.id, workId),
          columns: { id: true, showId: true },
        });
        if (!ep) return false;
        const show = await this.db.query.podcastShows.findFirst({
          where: eq(schema.podcastShows.id, ep.showId),
          columns: { id: true, isPrivate: true, localOwnerId: true },
        });
        if (!show) return false;
        if (show.isPrivate || show.localOwnerId) {
          return show.localOwnerId === userId;
        }
        return true;
      }
      if (workType === "live_tv_channel") {
        const ch = await this.db.query.liveTvChannels.findFirst({
          where: eq(schema.liveTvChannels.id, workId),
          columns: { id: true },
        });
        return !!ch;
      }
      if (workType === "club") {
        const club = await this.db.query.clubs.findFirst({
          where: eq(schema.clubs.id, workId),
          columns: { id: true, visibility: true },
        });
        if (!club) return false;
        if (club.visibility !== "private") return true;
        const member = await this.db.query.clubMembers.findFirst({
          where: and(
            eq(schema.clubMembers.clubId, club.id),
            eq(schema.clubMembers.userId, userId),
          ),
          columns: { clubId: true },
        });
        return !!member;
      }
    } catch {
      return false;
    }
    return false;
  }

  private async isOwnerActive(ownerId: string): Promise<boolean> {
    const owner = await this.db.query.users.findFirst({
      where: eq(schema.users.id, ownerId),
      columns: { id: true, disabledAt: true },
    });
    return !!owner && !owner.disabledAt;
  }

  private async isBlockedBetween(
    ownerId: string,
    viewerId: string,
  ): Promise<boolean> {
    if (ownerId === viewerId) return false;
    const block = await this.db.query.userBlocks.findFirst({
      where: or(
        and(
          eq(schema.userBlocks.blockerUserId, ownerId),
          eq(schema.userBlocks.blockedUserId, viewerId),
        ),
        and(
          eq(schema.userBlocks.blockerUserId, viewerId),
          eq(schema.userBlocks.blockedUserId, ownerId),
        ),
      ),
      columns: { blockerUserId: true },
    });
    return Boolean(block);
  }

  // ---- Policy (admin) ----

  async getPolicy(): Promise<PresencePolicy> {
    const row = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, POLICY_KEY),
    });
    if (!row?.value || typeof row.value !== "object") {
      return { ...DEFAULT_PRESENCE_POLICY };
    }
    const v = row.value as Partial<PresencePolicy>;
    return {
      enabled: typeof v.enabled === "boolean" ? v.enabled : true,
      readingRecencyHours:
        typeof v.readingRecencyHours === "number" &&
        Number.isFinite(v.readingRecencyHours)
          ? v.readingRecencyHours
          : DEFAULT_PRESENCE_POLICY.readingRecencyHours,
      readingDisconnectMinutes:
        typeof v.readingDisconnectMinutes === "number" &&
        Number.isFinite(v.readingDisconnectMinutes)
          ? v.readingDisconnectMinutes
          : typeof v.readingActiveLeaseMinutes === "number" &&
              Number.isFinite(v.readingActiveLeaseMinutes)
            ? v.readingActiveLeaseMinutes
            : DEFAULT_PRESENCE_POLICY.readingDisconnectMinutes,
      playbackDisconnectMinutes:
        typeof v.playbackDisconnectMinutes === "number" &&
        Number.isFinite(v.playbackDisconnectMinutes)
          ? v.playbackDisconnectMinutes
          : DEFAULT_PRESENCE_POLICY.playbackDisconnectMinutes,
      pausedPlaybackGraceMinutes:
        typeof v.pausedPlaybackGraceMinutes === "number" &&
        Number.isFinite(v.pausedPlaybackGraceMinutes)
          ? v.pausedPlaybackGraceMinutes
          : DEFAULT_PRESENCE_POLICY.pausedPlaybackGraceMinutes,
      idleThresholdMinutes:
        typeof v.idleThresholdMinutes === "number" &&
        Number.isFinite(v.idleThresholdMinutes)
          ? v.idleThresholdMinutes
          : DEFAULT_PRESENCE_POLICY.idleThresholdMinutes,
    };
  }

  async updatePolicy(patch: Partial<PresencePolicy>): Promise<PresencePolicy> {
    const current = await this.getPolicy();
    const next: PresencePolicy = {
      enabled: patch.enabled ?? current.enabled,
      readingRecencyHours:
        patch.readingRecencyHours ?? current.readingRecencyHours,
      readingDisconnectMinutes:
        patch.readingDisconnectMinutes ??
        patch.readingActiveLeaseMinutes ??
        current.readingDisconnectMinutes,
      playbackDisconnectMinutes:
        patch.playbackDisconnectMinutes ?? current.playbackDisconnectMinutes,
      pausedPlaybackGraceMinutes:
        patch.pausedPlaybackGraceMinutes ?? current.pausedPlaybackGraceMinutes,
      idleThresholdMinutes:
        patch.idleThresholdMinutes ?? current.idleThresholdMinutes,
    };
    const existing = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, POLICY_KEY),
    });
    if (existing) {
      await this.db
        .update(schema.systemSettings)
        .set({
          value: next as unknown as Record<string, unknown>,
          updatedAt: new Date(),
        })
        .where(eq(schema.systemSettings.key, POLICY_KEY));
    } else {
      await this.db.insert(schema.systemSettings).values({
        key: POLICY_KEY,
        value: next as unknown as Record<string, unknown>,
      });
    }
    if (this.hub) {
      await this.hub.publishAllWatched("privacy");
    }
    return next;
  }

  // ---- Preferences (user) ----

  private prefsFromValue(raw: unknown): PresencePreferences {
    if (typeof raw !== "object" || raw === null) {
      return { ...DEFAULT_PRESENCE_PREFERENCES };
    }
    const p = raw as Partial<PresencePreferences>;
    return {
      enabled: typeof p.enabled === "boolean" ? p.enabled : true,
      visibility:
        p.visibility === "friends" || p.visibility === "public"
          ? p.visibility
          : "private",
      readerEnabled:
        typeof p.readerEnabled === "boolean" ? p.readerEnabled : true,
      playerEnabled:
        typeof p.playerEnabled === "boolean" ? p.playerEnabled : true,
      clubEnabled: typeof p.clubEnabled === "boolean" ? p.clubEnabled : true,
      showMediaTitle:
        typeof p.showMediaTitle === "boolean" ? p.showMediaTitle : true,
      showArtwork: typeof p.showArtwork === "boolean" ? p.showArtwork : true,
      showProgress: typeof p.showProgress === "boolean" ? p.showProgress : true,
      showChapterDetail:
        typeof p.showChapterDetail === "boolean" ? p.showChapterDetail : true,
      externalBroadcastEnabled:
        typeof p.externalBroadcastEnabled === "boolean"
          ? p.externalBroadcastEnabled
          : false,
    };
  }

  async getPreferences(userId: string): Promise<PresencePreferences> {
    const raw = await readUserPreferenceJsonKey(this.db, userId, "presence");
    return this.prefsFromValue(raw);
  }

  async updatePreferences(
    userId: string,
    patch: Partial<PresencePreferences>,
  ): Promise<PresencePreferences> {
    const current = await this.getPreferences(userId);
    const next: PresencePreferences = {
      enabled: patch.enabled ?? current.enabled,
      visibility: patch.visibility ?? current.visibility,
      readerEnabled: patch.readerEnabled ?? current.readerEnabled,
      playerEnabled: patch.playerEnabled ?? current.playerEnabled,
      clubEnabled: patch.clubEnabled ?? current.clubEnabled,
      showMediaTitle: patch.showMediaTitle ?? current.showMediaTitle,
      showArtwork: patch.showArtwork ?? current.showArtwork,
      showProgress: patch.showProgress ?? current.showProgress,
      showChapterDetail: patch.showChapterDetail ?? current.showChapterDetail,
      externalBroadcastEnabled:
        patch.externalBroadcastEnabled ?? current.externalBroadcastEnabled,
    };
    await setUserPreferenceJsonKey(this.db, userId, "presence", next);
    await this.notifyUserChanged(userId, "privacy");
    return next;
  }

  // ---- Availability & Custom Status ----

  async getUserStatusState(userId: string, now: Date = new Date()) {
    const row = await this.db.query.userPresenceState.findFirst({
      where: eq(schema.userPresenceState.userId, userId),
    });
    const rawMode = row?.availabilityMode ?? "auto";
    const availabilityMode: PresenceAvailabilityMode = (
      PRESENCE_AVAILABILITY_MODES as readonly string[]
    ).includes(rawMode)
      ? (rawMode as PresenceAvailabilityMode)
      : "auto";
    const expired =
      row?.customStatusExpiresAt &&
      toDate(row.customStatusExpiresAt).getTime() <= now.getTime();
    const customStatus: PresenceCustomStatus | null =
      row?.customStatusText && !expired
        ? {
            text: row.customStatusText,
            emoji: row.customStatusEmoji ?? null,
            expiresAt: row.customStatusExpiresAt?.toISOString() ?? null,
          }
        : null;
    return {
      availabilityMode,
      customStatus,
      lastSeenAt: row?.lastSeenAt ?? null,
    };
  }

  async updateUserStatusState(
    userId: string,
    input: PresenceStatusUpdateInput,
  ) {
    const now = new Date();
    const current = await this.db.query.userPresenceState.findFirst({
      where: eq(schema.userPresenceState.userId, userId),
    });
    const nextMode =
      input.availabilityMode ?? current?.availabilityMode ?? "auto";
    let nextText = current?.customStatusText ?? null;
    let nextEmoji = current?.customStatusEmoji ?? null;
    let nextExpiresAt = current?.customStatusExpiresAt ?? null;
    if (input.customStatus === null) {
      nextText = null;
      nextEmoji = null;
      nextExpiresAt = null;
    } else if (input.customStatus !== undefined) {
      nextText = input.customStatus.text;
      nextEmoji = input.customStatus.emoji ?? null;
      nextExpiresAt = input.customStatus.expiresInMinutes
        ? new Date(now.getTime() + input.customStatus.expiresInMinutes * 60_000)
        : null;
    }

    await this.db
      .insert(schema.userPresenceState)
      .values({
        userId,
        availabilityMode: nextMode,
        customStatusText: nextText,
        customStatusEmoji: nextEmoji,
        customStatusExpiresAt: nextExpiresAt,
        lastSeenAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.userPresenceState.userId,
        set: {
          availabilityMode: nextMode,
          customStatusText: nextText,
          customStatusEmoji: nextEmoji,
          customStatusExpiresAt: nextExpiresAt,
          lastSeenAt: now,
          updatedAt: now,
        },
      });
    await this.notifyUserChanged(
      userId,
      nextMode === "invisible" ? "invisible" : "ended",
    );
    return this.getUserStatusState(userId, now);
  }

  async touchUserSeen(userId: string): Promise<void> {
    const now = new Date();
    await this.db
      .insert(schema.userPresenceState)
      .values({
        userId,
        availabilityMode: "auto",
        lastSeenAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.userPresenceState.userId,
        set: { lastSeenAt: now, updatedAt: now },
      });
  }

  resolveEffectiveAvailability(
    availabilityMode: PresenceAvailabilityMode,
    hasActiveShell: boolean,
    hasLiveSession: boolean,
    lastSeenAt: Date | null,
    policy: PresencePolicy,
    now: Date,
  ): EffectiveAvailability {
    if (availabilityMode === "invisible") return "offline";
    if (availabilityMode === "dnd") return "dnd";
    if (availabilityMode === "idle") return "idle";
    if (availabilityMode === "online") return "online";
    if (hasActiveShell || hasLiveSession) return "online";
    if (lastSeenAt) {
      const elapsed = now.getTime() - toDate(lastSeenAt).getTime();
      const idleMs = policy.idleThresholdMinutes * 60_000;
      if (elapsed <= idleMs) return "online";
      if (elapsed <= idleMs * 3) return "idle";
    }
    return "offline";
  }

  // ---- Session lifecycle ----

  private async assertWorkAccessible(
    userId: string,
    workType: string,
    workId: string,
  ): Promise<void> {
    const resolved = await this.resolveWorkDisplay(workType, workId);
    if (!resolved) throw new NotFoundError("Work not found");
    const allowed = await this.canUserAccessWork(userId, workType, workId);
    if (!allowed) throw new NotFoundError("Work not found");
  }

  async startPresence(
    userId: string,
    input: PresenceStartInput,
  ): Promise<PresenceRow> {
    // Canonical Work reference & library access are mandatory for owned sources.
    if (
      input.source === "feylore-reader" ||
      input.source === "feylore-player"
    ) {
      await this.assertWorkAccessible(userId, input.workType, input.workId);
    } else if (input.workType && input.workId) {
      // Integration sources: unresolved/inaccessible works are not published as presence.
      const resolved = await this.resolveWorkDisplay(
        input.workType,
        input.workId,
      );
      if (!resolved) throw new NotFoundError("Work not found");
      const allowed = await this.canUserAccessWork(
        userId,
        input.workType,
        input.workId,
      );
      if (!allowed) throw new NotFoundError("Work not found");
    }

    const policy = await this.getPolicy();
    const now = new Date();
    const isPlayback = input.kind === "listening" || input.kind === "watching";
    const initialMetadata = (input.metadata ?? {}) as Record<string, unknown>;
    const expiresAt = this.computeExpiresAt(
      input.kind,
      initialMetadata,
      policy,
      now,
    );

    const row = await this.db.transaction(async (tx) => {
      if (input.sourceInstance) {
        const lockKey = `presence:${userId}:${input.source}:${input.sourceInstance}`;
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`,
        );
        const existing = await tx.query.presenceSessions.findFirst({
          where: and(
            eq(schema.presenceSessions.userId, userId),
            isNull(schema.presenceSessions.endedAt),
            eq(schema.presenceSessions.source, input.source),
            eq(schema.presenceSessions.sourceInstance, input.sourceInstance),
          ),
          orderBy: [desc(schema.presenceSessions.lastEngagedAt)],
        });
        if (
          existing &&
          existing.workType === input.workType &&
          existing.workId === input.workId &&
          (!existing.expiresAt ||
            toDate(existing.expiresAt).getTime() >= now.getTime())
        ) {
          const merged = this.mergeMetadata(existing.metadata, input.metadata);
          const nextExp = this.computeExpiresAt(
            existing.kind,
            merged,
            policy,
            now,
          );
          await tx
            .update(schema.presenceSessions)
            .set({
              lastEngagedAt: now,
              expiresAt: nextExp,
              metadata: merged,
              updatedAt: now,
            })
            .where(eq(schema.presenceSessions.id, existing.id));
          return (await tx.query.presenceSessions.findFirst({
            where: eq(schema.presenceSessions.id, existing.id),
          }))!;
        }

        // Close any superseded or stale open session on the same device & source.
        await tx
          .update(schema.presenceSessions)
          .set({ endedAt: now, updatedAt: now })
          .where(
            and(
              eq(schema.presenceSessions.userId, userId),
              isNull(schema.presenceSessions.endedAt),
              eq(schema.presenceSessions.source, input.source),
              eq(schema.presenceSessions.sourceInstance, input.sourceInstance),
            ),
          );
      }

      const id = generateId();
      await tx.insert(schema.presenceSessions).values({
        id,
        userId,
        kind: input.kind,
        workType: input.workType,
        workId: input.workId,
        expressionId: input.expressionId ?? null,
        manifestationId: input.manifestationId ?? null,
        representationId: input.representationId ?? null,
        source: input.source,
        sourceInstance: input.sourceInstance ?? null,
        startedAt: now,
        lastEngagedAt: now,
        lastHeartbeatAt: isPlayback ? now : null,
        expiresAt,
        endedAt: null,
        metadata: initialMetadata,
      });
      const inserted = await tx.query.presenceSessions.findFirst({
        where: eq(schema.presenceSessions.id, id),
      });
      if (!inserted) throw new NotFoundError("Presence session not found");
      return inserted;
    });

    await this.touchUserSeen(userId);
    await this.notifyUserChanged(userId);
    return row;
  }

  private isRedundantTick(
    row: PresenceRow,
    incoming: PresenceMetadata | undefined,
    now: Date,
  ): boolean {
    const elapsed = now.getTime() - toDate(row.lastEngagedAt).getTime();
    if (elapsed >= HEARTBEAT_COALESCE_MS) return false;
    if (!incoming || Object.keys(incoming).length === 0) return true;
    const prevMeta =
      typeof row.metadata === "object" && row.metadata !== null
        ? (row.metadata as Record<string, unknown>)
        : {};
    for (const [k, v] of Object.entries(incoming)) {
      if (prevMeta[k] !== v) return false;
    }
    return true;
  }

  private async assertNotExpiredOrEnded(
    row: PresenceRow,
    now: Date,
  ): Promise<void> {
    if (row.endedAt) {
      throw new ForbiddenError("Presence session has ended");
    }
    if (row.expiresAt && toDate(row.expiresAt).getTime() < now.getTime()) {
      await this.db
        .update(schema.presenceSessions)
        .set({ endedAt: row.expiresAt, updatedAt: now })
        .where(
          and(
            eq(schema.presenceSessions.id, row.id),
            isNull(schema.presenceSessions.endedAt),
          ),
        );
      throw new ForbiddenError("Presence session has expired");
    }
  }

  async touchPresence(
    userId: string,
    sessionId: string,
    metadata?: PresenceMetadata,
  ): Promise<PresenceRow> {
    const row = await this.ownSession(userId, sessionId);
    const now = new Date();
    await this.assertNotExpiredOrEnded(row, now);
    if (this.isRedundantTick(row, metadata, now)) {
      return row;
    }
    const policy = await this.getPolicy();
    const merged = this.mergeMetadata(row.metadata, metadata);
    const expiresAt = this.computeExpiresAt(row.kind, merged, policy, now);
    await this.db
      .update(schema.presenceSessions)
      .set({
        lastEngagedAt: now,
        expiresAt,
        metadata: merged,
        updatedAt: now,
      })
      .where(eq(schema.presenceSessions.id, sessionId));
    await this.touchUserSeen(userId);
    await this.notifyUserChanged(userId);
    return (await this.db.query.presenceSessions.findFirst({
      where: eq(schema.presenceSessions.id, sessionId),
    }))!;
  }

  async heartbeatPresence(
    userId: string,
    sessionId: string,
    metadata?: PresenceMetadata,
  ): Promise<PresenceRow> {
    const row = await this.ownSession(userId, sessionId);
    const now = new Date();
    await this.assertNotExpiredOrEnded(row, now);
    if (row.kind === "reading") {
      throw new ForbiddenError("Reading sessions use touch, not heartbeat");
    }
    const normalizedIncoming: PresenceMetadata = {
      ...(metadata ?? {}),
      paused: metadata?.paused ?? false,
    };
    if (this.isRedundantTick(row, normalizedIncoming, now)) {
      return row;
    }
    const policy = await this.getPolicy();
    const merged = this.mergeMetadata(row.metadata, normalizedIncoming);
    const expiresAt = this.computeExpiresAt(row.kind, merged, policy, now);
    await this.db
      .update(schema.presenceSessions)
      .set({
        lastEngagedAt: now,
        lastHeartbeatAt: now,
        expiresAt,
        metadata: merged,
        updatedAt: now,
      })
      .where(eq(schema.presenceSessions.id, sessionId));
    await this.touchUserSeen(userId);
    await this.notifyUserChanged(userId);
    return (await this.db.query.presenceSessions.findFirst({
      where: eq(schema.presenceSessions.id, sessionId),
    }))!;
  }

  async endPresence(userId: string, sessionId: string): Promise<PresenceRow> {
    const row = await this.ownSession(userId, sessionId);
    if (row.endedAt) return row;
    const now = new Date();
    await this.db
      .update(schema.presenceSessions)
      .set({ endedAt: now, updatedAt: now })
      .where(eq(schema.presenceSessions.id, sessionId));
    await this.notifyUserChanged(userId, "ended");
    return (await this.db.query.presenceSessions.findFirst({
      where: eq(schema.presenceSessions.id, sessionId),
    }))!;
  }

  private async ownSession(
    userId: string,
    sessionId: string,
  ): Promise<PresenceRow> {
    const row = await this.db.query.presenceSessions.findFirst({
      where: eq(schema.presenceSessions.id, sessionId),
    });
    if (!row || row.userId !== userId)
      throw new NotFoundError("Presence session not found");
    return row;
  }

  private mergeMetadata(
    stored: unknown,
    incoming: PresenceMetadata | undefined,
  ): Record<string, unknown> {
    const base =
      typeof stored === "object" && stored !== null
        ? { ...(stored as Record<string, unknown>) }
        : {};
    if (!incoming) return base;
    return { ...base, ...incoming };
  }

  async listUserSessions(userId: string, limit = 50): Promise<PresenceRow[]> {
    const rows = await this.db
      .select()
      .from(schema.presenceSessions)
      .where(eq(schema.presenceSessions.userId, userId))
      .orderBy(desc(schema.presenceSessions.lastEngagedAt))
      .limit(Math.min(Math.max(limit, 1), 100));
    return rows;
  }

  async expireStaleSessions(now: Date = new Date()): Promise<number> {
    const expired = await this.db
      .update(schema.presenceSessions)
      .set({ endedAt: now, updatedAt: now })
      .where(
        and(
          isNull(schema.presenceSessions.endedAt),
          lt(schema.presenceSessions.expiresAt, now),
        ),
      )
      .returning({
        id: schema.presenceSessions.id,
        userId: schema.presenceSessions.userId,
      });
    // Also clear expired custom statuses and notify affected watchers so UI
    // falls back to automatic activity immediately.
    const expiredStatuses = await this.db
      .update(schema.userPresenceState)
      .set({
        customStatusText: null,
        customStatusEmoji: null,
        customStatusExpiresAt: null,
        updatedAt: now,
      })
      .where(lt(schema.userPresenceState.customStatusExpiresAt, now))
      .returning({ userId: schema.userPresenceState.userId });
    if (
      (this.hub || this.unifiedHub) &&
      (expired.length > 0 || expiredStatuses.length > 0)
    ) {
      const affectedUsers = Array.from(
        new Set([
          ...expired.map((r) => r.userId),
          ...expiredStatuses.map((r) => r.userId),
        ]),
      );
      for (const uid of affectedUsers) {
        await this.notifyUserChanged(uid, "expired");
      }
    }
    return expired.length;
  }

  async pruneOldSessions(
    retentionDays = 35,
    now: Date = new Date(),
  ): Promise<number> {
    const policy = await this.getPolicy();
    const minHours = Math.max(policy.readingRecencyHours, retentionDays * 24);
    const cutoff = new Date(now.getTime() - minHours * 3_600_000);
    const deleted = await this.db
      .delete(schema.presenceSessions)
      .where(
        and(
          lt(schema.presenceSessions.lastEngagedAt, cutoff),
          or(
            lt(schema.presenceSessions.endedAt, cutoff),
            lt(schema.presenceSessions.expiresAt, cutoff),
          ),
        ),
      )
      .returning({ id: schema.presenceSessions.id });
    return deleted.length;
  }

  // ---- Resolver ----

  private async filterAccessibleForViewer(
    sessions: PresenceRow[],
    viewerId: string,
  ): Promise<PresenceRow[]> {
    const cache = new Map<string, boolean>();
    const out: PresenceRow[] = [];
    for (const s of sessions) {
      const key = `${s.workType}:${s.workId}`;
      let allowed = cache.get(key);
      if (allowed === undefined) {
        allowed = await this.canUserAccessWork(viewerId, s.workType, s.workId);
        cache.set(key, allowed);
      }
      if (allowed) out.push(s);
    }
    return out;
  }

  async resolvePresenceForViewer(
    ownerId: string,
    viewerId: string | null,
  ): Promise<PresenceView | null> {
    const policy = await this.getPolicy();
    if (!policy.enabled) return null;
    if (!(await this.isOwnerActive(ownerId))) return null;
    const prefs = await this.getPreferences(ownerId);
    if (!prefs.enabled) return null;

    const canSee = await this.canViewerSeePresence(
      ownerId,
      viewerId,
      prefs.visibility,
    );
    if (!canSee || !viewerId) return null;
    if (await this.isBlockedBetween(ownerId, viewerId)) return null;

    const sessions = await this.listUserSessions(ownerId, 50);
    const now = new Date();
    const sourceFiltered = this.filterBySource(sessions, prefs);
    const eligible = await this.filterAccessibleForViewer(
      sourceFiltered,
      viewerId,
    );

    const livePlayback = this.newestActivePlayback(eligible, policy, now);
    if (livePlayback) {
      const view = await this.toPresenceView(livePlayback, "live");
      if (view) return view;
    }

    const liveReading = this.newestLiveReading(eligible, policy, now);
    if (liveReading) {
      const view = await this.toPresenceView(liveReading, "live");
      if (view) return view;
    }

    const recentReading = this.newestRecentReading(eligible, policy, now);
    if (recentReading) {
      const view = await this.toPresenceView(recentReading, "recent");
      if (view) return view;
    }

    return null;
  }

  /** All simultaneously live/recent sessions (privacy-filtered, inaccessible/disabled works dropped). */
  async listActiveForViewer(
    ownerId: string,
    viewerId: string | null,
  ): Promise<PresenceView[]> {
    const policy = await this.getPolicy();
    if (!policy.enabled) return [];
    if (!(await this.isOwnerActive(ownerId))) return [];
    const prefs = await this.getPreferences(ownerId);
    if (!prefs.enabled) return [];
    const canSee = await this.canViewerSeePresence(
      ownerId,
      viewerId,
      prefs.visibility,
    );
    if (!canSee || !viewerId) return [];
    if (await this.isBlockedBetween(ownerId, viewerId)) return [];

    const sessions = await this.listUserSessions(ownerId, 50);
    const now = new Date();
    const sourceFiltered = this.filterBySource(sessions, prefs);
    const eligible = await this.filterAccessibleForViewer(
      sourceFiltered,
      viewerId,
    );
    const out: PresenceView[] = [];

    const isOwner = viewerId === ownerId;
    const redact = (v: PresenceView) =>
      this.redactPresenceView(v, prefs, isOwner);

    const livePlayback = this.newestActivePlayback(eligible, policy, now);
    if (livePlayback) {
      const view = await this.toPresenceView(livePlayback, "live");
      if (view) out.push(redact(view));
    }
    const liveReading = this.newestLiveReading(eligible, policy, now);
    if (liveReading && liveReading.id !== livePlayback?.id) {
      const view = await this.toPresenceView(liveReading, "live");
      if (view) out.push(redact(view));
    }
    if (out.length === 0) {
      const recentReading = this.newestRecentReading(eligible, policy, now);
      if (recentReading) {
        const view = await this.toPresenceView(recentReading, "recent");
        if (view) out.push(redact(view));
      }
    }
    return out;
  }

  /**
   * Server-side granular disclosure redaction applied before serialization,
   * SSE delivery, and outbound projection. Suppresses workId/href when media
   * identity/title is hidden.
   */
  redactPresenceView(
    view: PresenceView,
    prefs: PresencePreferences,
    isOwner: boolean,
  ): PresenceView {
    if (isOwner) return view;
    const hideTitle = !prefs.showMediaTitle;
    const hideArtwork = hideTitle || !prefs.showArtwork;
    const hideProgress = !prefs.showProgress;
    const hideChapter = hideTitle || !prefs.showChapterDetail;

    const nextMeta = view.metadata ? { ...view.metadata } : undefined;
    if (nextMeta) {
      if (hideProgress) {
        delete nextMeta.progressPercent;
        delete nextMeta.remainingSeconds;
      }
      if (hideChapter) {
        delete nextMeta.chapterTitle;
        delete nextMeta.locator;
        delete nextMeta.episodeWorkId;
      }
    }

    const genericLabel =
      view.kind === "reading"
        ? "Reading"
        : view.kind === "listening"
          ? "Listening"
          : "Watching";

    return {
      ...view,
      workId: hideTitle ? "" : view.workId,
      title: hideTitle ? genericLabel : view.title,
      subtitle: hideTitle ? null : view.subtitle,
      href: hideTitle ? null : view.href,
      coverUrl: hideArtwork ? null : view.coverUrl,
      metadata: nextMeta,
    };
  }

  private filterBySource(
    sessions: PresenceRow[],
    prefs: PresencePreferences,
  ): PresenceRow[] {
    return sessions.filter((s) => {
      if (s.workType === "club" && !prefs.clubEnabled) return false;
      if (s.source === "feylore-reader" && !prefs.readerEnabled) return false;
      if (s.source === "feylore-player" && !prefs.playerEnabled) return false;
      return true;
    });
  }

  /**
   * Full presence snapshot for a viewer (availability + custom status + primary + concurrent activities).
   * Enforces profile visibility, presence visibility, invisible mode, blocking, module enablement, and library access.
   */
  async resolveSnapshotForViewer(
    ownerId: string,
    viewerId: string | null,
  ): Promise<PresenceSnapshot | null> {
    const now = new Date();
    const policy = await this.getPolicy();
    if (!(await this.isOwnerActive(ownerId))) return null;

    const isOwner = viewerId === ownerId;
    const statusState = await this.getUserStatusState(ownerId, now);
    const prefs = await this.getPreferences(ownerId);

    if (!viewerId) return null;
    if (await this.isBlockedBetween(ownerId, viewerId)) return null;

    const canSee = await this.canViewerSeePresence(
      ownerId,
      viewerId,
      prefs.visibility,
    );
    if (!canSee || !policy.enabled || !prefs.enabled) {
      return {
        userId: ownerId,
        availability: "offline",
        ...(isOwner ? { availabilityMode: statusState.availabilityMode } : {}),
        customStatus: null,
        primary: null,
        activities: [],
      };
    }

    // Invisible mode suppresses live availability, custom status, and activities to other viewers.
    if (statusState.availabilityMode === "invisible" && !isOwner) {
      return {
        userId: ownerId,
        availability: "offline",
        customStatus: null,
        primary: null,
        activities: [],
      };
    }

    const activities = await this.listActiveForViewer(ownerId, viewerId);
    const primary = activities[0] ?? null;
    const hasLiveSession = activities.some((a) => a.liveness === "live");
    const hasActiveShell = this.hub
      ? this.hub.hasActiveConnection(ownerId)
      : false;
    const availability = this.resolveEffectiveAvailability(
      statusState.availabilityMode,
      hasActiveShell,
      hasLiveSession,
      statusState.lastSeenAt,
      policy,
      now,
    );

    return {
      userId: ownerId,
      availability,
      ...(isOwner ? { availabilityMode: statusState.availabilityMode } : {}),
      customStatus: statusState.customStatus,
      primary,
      activities,
    };
  }

  async resolveSnapshotByUserId(ownerUserId: string, viewerId: string) {
    const profileUser = await this.profiles.findById(ownerUserId);
    if (!profileUser) return null;
    const canViewProfile = await this.profiles.canViewProfileAsync(
      profileUser,
      viewerId,
    );
    if (!canViewProfile) {
      return {
        event: {
          type: "presence.removed" as const,
          userId: ownerUserId,
          reason: "privacy" as const,
        },
      };
    }
    const snapshot = await this.resolveSnapshotForViewer(
      profileUser.id,
      viewerId,
    );
    if (!snapshot) {
      return {
        event: {
          type: "presence.removed" as const,
          userId: profileUser.id,
          reason: "privacy" as const,
        },
      };
    }
    return {
      event: {
        type: "presence.updated" as const,
        userId: profileUser.id,
        snapshot,
      },
    };
  }

  async resolveSnapshotsForFriends(
    friendIds: string[],
    viewerId: string,
  ): Promise<Map<string, PresenceSnapshot | null>> {
    const result = new Map<string, PresenceSnapshot | null>();
    if (friendIds.length === 0) return result;

    const policy = await this.getPolicy();
    if (!policy.enabled) {
      for (const fid of friendIds) {
        result.set(fid, {
          userId: fid,
          availability: "offline",
          customStatus: null,
          primary: null,
          activities: [],
        });
      }
      return result;
    }

    const [prefsRows, stateRows, sessionRows] = await Promise.all([
      this.db
        .select({
          userId: schema.userPreferences.userId,
          settingsJson: schema.userPreferences.settingsJson,
        })
        .from(schema.userPreferences)
        .where(inArray(schema.userPreferences.userId, friendIds)),
      this.db
        .select({
          userId: schema.userPresenceState.userId,
          availabilityMode: schema.userPresenceState.availabilityMode,
          customStatusText: schema.userPresenceState.customStatusText,
          lastSeenAt: schema.userPresenceState.lastSeenAt,
        })
        .from(schema.userPresenceState)
        .where(inArray(schema.userPresenceState.userId, friendIds)),
      this.db
        .select({ userId: schema.presenceSessions.userId })
        .from(schema.presenceSessions)
        .where(
          and(
            inArray(schema.presenceSessions.userId, friendIds),
            isNull(schema.presenceSessions.endedAt),
          ),
        ),
    ]);

    const prefsMap = new Map(
      prefsRows.map((r) => [
        r.userId,
        (r.settingsJson as Record<string, unknown> | null)?.presence as
          | { enabled?: boolean; visibility?: string }
          | undefined,
      ]),
    );
    const stateMap = new Map(stateRows.map((r) => [r.userId, r]));
    const activeSessionUsers = new Set(sessionRows.map((r) => r.userId));
    const recentCutoff = Date.now() - 5 * 60_000;

    const needFullResolve: string[] = [];
    for (const fid of friendIds) {
      const p = prefsMap.get(fid);
      const vis = p?.visibility ?? DEFAULT_PRESENCE_PREFERENCES.visibility;
      const enabled = p?.enabled ?? DEFAULT_PRESENCE_PREFERENCES.enabled;
      const st = stateMap.get(fid);
      const hasActivity =
        activeSessionUsers.has(fid) ||
        Boolean(st?.customStatusText) ||
        (st?.availabilityMode && st.availabilityMode !== "auto") ||
        (st?.lastSeenAt && st.lastSeenAt.getTime() >= recentCutoff);

      if (!enabled || vis === "private" || !hasActivity) {
        result.set(fid, {
          userId: fid,
          availability: "offline",
          customStatus: null,
          primary: null,
          activities: [],
        });
      } else {
        needFullResolve.push(fid);
      }
    }

    if (needFullResolve.length > 0) {
      const resolved = await Promise.all(
        needFullResolve.map(async (fid) => ({
          fid,
          snap: await this.resolveSnapshotForViewer(fid, viewerId),
        })),
      );
      for (const { fid, snap } of resolved) {
        result.set(fid, snap);
      }
    }

    return result;
  }

  /**
   * Redacted outbound snapshot for future V2 adapters (Discord Rich Presence,
   * federated presence). Returns null unless user opted into externalBroadcastEnabled.
   */
  async toSanitizedOutboundSnapshot(
    userId: string,
  ): Promise<SanitizedPresenceSnapshot | null> {
    const prefs = await this.getPreferences(userId);
    if (!prefs.enabled || !prefs.externalBroadcastEnabled) return null;
    const snapshot = await this.resolveSnapshotForViewer(userId, userId);
    if (!snapshot || snapshot.availability === "offline") return null;
    const redactedPrimary = snapshot.primary
      ? this.redactPresenceView(snapshot.primary, prefs, false)
      : null;
    return {
      userId,
      availability: snapshot.availability,
      customStatus: snapshot.customStatus,
      primary: redactedPrimary
        ? {
            kind: redactedPrimary.kind,
            workType: redactedPrimary.workType,
            title: redactedPrimary.title,
            subtitle: redactedPrimary.subtitle ?? null,
            liveness: redactedPrimary.liveness,
            paused: redactedPrimary.paused === true,
            progressPercent: redactedPrimary.metadata?.progressPercent,
            remainingSeconds: redactedPrimary.metadata?.remainingSeconds,
          }
        : null,
    };
  }

  private async canViewerSeePresence(
    ownerId: string,
    viewerId: string | null,
    visibility: PresencePreferences["visibility"],
  ): Promise<boolean> {
    if (!viewerId) return false;
    if (viewerId === ownerId) return true;
    if (visibility === "private") return false;
    if (visibility === "public") return true;
    // "friends" == shared club membership (same definition as activity visibility).
    return this.profiles.usersShareClub(viewerId, ownerId);
  }

  newestActivePlayback(
    sessions: PresenceRow[],
    policy: PresencePolicy,
    now: Date,
  ): PresenceRow | null {
    const candidates = sessions.filter((s) => {
      if (s.kind !== "listening" && s.kind !== "watching") return false;
      if (s.endedAt) return false;
      if (s.expiresAt && toDate(s.expiresAt).getTime() < now.getTime()) {
        return false;
      }
      const engaged = toDate(s.lastEngagedAt).getTime();
      const heartbeat = s.lastHeartbeatAt
        ? toDate(s.lastHeartbeatAt).getTime()
        : 0;
      const disconnectMs = policy.playbackDisconnectMinutes * 60_000;
      const graceMs = policy.pausedPlaybackGraceMinutes * 60_000;
      if (now.getTime() - heartbeat <= disconnectMs) return true;
      // Paused grace: no heartbeat, but an explicit paused touch within grace.
      if (isPausedMetadata(s.metadata) && now.getTime() - engaged <= graceMs)
        return true;
      return false;
    });
    candidates.sort((a, b) => {
      const pausedDiff =
        Number(isPausedMetadata(a.metadata)) -
        Number(isPausedMetadata(b.metadata));
      if (pausedDiff !== 0) return pausedDiff;
      const timeDiff =
        toDate(b.lastEngagedAt).getTime() - toDate(a.lastEngagedAt).getTime();
      if (timeDiff !== 0) return timeDiff;
      return b.id.localeCompare(a.id);
    });
    return candidates[0] ?? null;
  }

  newestLiveReading(
    sessions: PresenceRow[],
    policy: PresencePolicy = DEFAULT_PRESENCE_POLICY,
    now: Date = new Date(),
  ): PresenceRow | null {
    const leaseMs = policy.readingDisconnectMinutes * 60_000;
    const candidates = sessions.filter((s) => {
      if (s.kind !== "reading" || s.endedAt) return false;
      if (s.expiresAt) {
        return toDate(s.expiresAt).getTime() >= now.getTime();
      }
      return now.getTime() - toDate(s.lastEngagedAt).getTime() <= leaseMs;
    });
    candidates.sort((a, b) => {
      const timeDiff =
        toDate(b.lastEngagedAt).getTime() - toDate(a.lastEngagedAt).getTime();
      if (timeDiff !== 0) return timeDiff;
      return b.id.localeCompare(a.id);
    });
    return candidates[0] ?? null;
  }

  newestRecentReading(
    sessions: PresenceRow[],
    policy: PresencePolicy,
    now: Date,
  ): PresenceRow | null {
    const cutoff = now.getTime() - policy.readingRecencyHours * 3_600_000;
    const candidates = sessions.filter(
      (s) =>
        s.kind === "reading" && toDate(s.lastEngagedAt).getTime() >= cutoff,
    );
    candidates.sort((a, b) => {
      const timeDiff =
        toDate(b.lastEngagedAt).getTime() - toDate(a.lastEngagedAt).getTime();
      if (timeDiff !== 0) return timeDiff;
      return b.id.localeCompare(a.id);
    });
    return candidates[0] ?? null;
  }

  // ---- View enrichment ----

  async toPresenceView(
    session: PresenceRow,
    liveness: "live" | "recent",
  ): Promise<PresenceView | null> {
    const display = await this.resolveWorkDisplay(
      session.workType,
      session.workId,
    );
    if (!display) return null; // deleted/restricted works drop out of presence
    const metadata = await this.enrichMetadata(session);
    return {
      kind: session.kind as PresenceKind,
      sessionId: session.id,
      workType: session.workType,
      workId: session.workId,
      title: display.title,
      subtitle: display.subtitle ?? null,
      href: display.href ?? null,
      coverUrl: display.coverUrl ?? null,
      liveness,
      paused: liveness === "live" && isPausedMetadata(metadata),
      lastEngagedAt: toDate(session.lastEngagedAt).toISOString(),
      metadata,
    };
  }

  private async enrichMetadata(
    session: PresenceRow,
  ): Promise<PresenceMetadata> {
    const base =
      typeof session.metadata === "object" && session.metadata !== null
        ? { ...(session.metadata as Record<string, unknown>) }
        : {};
    try {
      if (session.kind === "reading" && session.representationId) {
        const progress = await this.db.query.representationProgress.findFirst({
          where: and(
            eq(schema.representationProgress.userId, session.userId),
            eq(
              schema.representationProgress.representationId,
              session.representationId,
            ),
          ),
        });
        if (progress && base.progressPercent === undefined) {
          const prov = progress.nativeProvenanceJson as {
            rawValue?: Record<string, unknown>;
          } | null;
          const pct = readingProgressPercent(
            prov?.rawValue ?? progress.locatorJson,
          );
          if (pct !== null) base.progressPercent = pct;
        }
      } else if (
        (session.kind === "listening" || session.kind === "watching") &&
        base.progressPercent === undefined
      ) {
        const row = await this.db.query.representationProgress.findFirst({
          where: and(
            eq(schema.representationProgress.userId, session.userId),
            eq(schema.representationProgress.workType, session.workType),
            eq(schema.representationProgress.workId, session.workId),
          ),
          orderBy: (rp, { desc }) => [desc(rp.updatedAt)],
        });
        const prov = row?.nativeProvenanceJson as {
          rawValue?: { positionSeconds?: number; durationSeconds?: number };
        } | null;
        const locator = (prov?.rawValue ?? row?.locatorJson) as
          { positionSeconds?: number; durationSeconds?: number } | undefined;
        if (
          locator &&
          typeof locator.positionSeconds === "number" &&
          typeof locator.durationSeconds === "number" &&
          locator.durationSeconds > 0
        ) {
          base.progressPercent = Math.round(
            (locator.positionSeconds / locator.durationSeconds) * 100,
          );
          base.remainingSeconds = Math.max(
            0,
            Math.round(locator.durationSeconds - locator.positionSeconds),
          );
        }
      }
    } catch {
      // Enrichment is best-effort; stored metadata always wins.
    }
    return base as PresenceMetadata;
  }

  async resolveWorkDisplay(
    workType: string,
    workId: string,
  ): Promise<{
    title: string;
    subtitle?: string;
    href?: string;
    coverUrl?: string;
  } | null> {
    const coverUrl = (fileId: string | null | undefined) =>
      fileId ? `/api/v1/files/${fileId}/content` : undefined;
    try {
      if (workType === "comic") {
        const comic =
          (await this.db.query.comics.findFirst({
            where: eq(schema.comics.id, workId),
          })) ??
          (await this.db.query.comics.findFirst({
            where: eq(schema.comics.slug, workId),
          }));
        return comic
          ? {
              title: comic.title,
              href: `/comics/${comic.slug}`,
              coverUrl: coverUrl(comic.coverFileId),
            }
          : null;
      }
      if (workType === "book") {
        const book =
          (await this.db.query.books.findFirst({
            where: eq(schema.books.id, workId),
          })) ??
          (await this.db.query.books.findFirst({
            where: eq(schema.books.slug, workId),
          }));
        if (!book) return null;
        const authors = await this.db
          .select({ name: schema.bookAuthors.name })
          .from(schema.bookAuthors)
          .where(eq(schema.bookAuthors.bookId, book.id));
        return {
          title: book.title,
          subtitle: authors[0]?.name,
          href: `/books/${book.slug}`,
          coverUrl: coverUrl(book.coverFileId),
        };
      }
      if (workType === "audiobook") {
        const ab =
          (await this.db.query.audiobooks.findFirst({
            where: eq(schema.audiobooks.id, workId),
          })) ??
          (await this.db.query.audiobooks.findFirst({
            where: eq(schema.audiobooks.slug, workId),
          }));
        if (!ab) return null;
        const narrators = await this.db
          .select({ name: schema.audiobookNarrators.name })
          .from(schema.audiobookNarrators)
          .where(eq(schema.audiobookNarrators.audiobookId, ab.id));
        return {
          title: ab.title,
          subtitle: narrators[0]?.name,
          href: `/audiobooks/${ab.slug}`,
          coverUrl: coverUrl(ab.coverFileId),
        };
      }
      if (workType === "movie") {
        const movie =
          (await this.db.query.movies.findFirst({
            where: eq(schema.movies.id, workId),
          })) ??
          (await this.db.query.movies.findFirst({
            where: eq(schema.movies.slug, workId),
          }));
        if (!movie) return null;
        return {
          title: movie.title,
          subtitle: movie.releaseDate ?? undefined,
          href: `/movies/${movie.slug}`,
          coverUrl: coverUrl(movie.coverFileId),
        };
      }
      if (workType === "album") {
        const album =
          (await this.db.query.albums.findFirst({
            where: eq(schema.albums.id, workId),
          })) ??
          (await this.db.query.albums.findFirst({
            where: eq(schema.albums.slug, workId),
          }));
        if (!album) return null;
        return {
          title: album.title,
          href: `/music/albums/${album.slug}`,
          coverUrl: coverUrl(album.coverFileId),
        };
      }
      if (workType === "track") {
        const track = await this.db.query.musicTracks.findFirst({
          where: eq(schema.musicTracks.id, workId),
        });
        if (!track) return null;
        const album = await this.db.query.albums.findFirst({
          where: eq(schema.albums.id, track.albumId),
        });
        return {
          title: track.title,
          subtitle: album?.title,
          href: album ? `/music/albums/${album.slug}` : undefined,
          coverUrl: coverUrl(album?.coverFileId),
        };
      }
      if (workType === "show") {
        const show =
          (await this.db.query.tvShows.findFirst({
            where: eq(schema.tvShows.id, workId),
          })) ??
          (await this.db.query.tvShows.findFirst({
            where: eq(schema.tvShows.slug, workId),
          }));
        if (!show) return null;
        return {
          title: show.title,
          href: `/tv/shows/${show.slug}`,
          coverUrl: coverUrl(show.coverFileId),
        };
      }
      if (workType === "tv_episode") {
        const episode = await this.db.query.tvEpisodes.findFirst({
          where: eq(schema.tvEpisodes.id, workId),
        });
        if (!episode) return null;
        const show = await this.db.query.tvShows.findFirst({
          where: eq(schema.tvShows.id, episode.showId),
        });
        return {
          title: episode.title,
          subtitle: show?.title,
          href: show ? `/tv/shows/${show.slug}` : undefined,
          coverUrl: coverUrl(episode.coverFileId ?? show?.coverFileId),
        };
      }
      if (workType === "podcast_episode") {
        const episode = await this.db.query.podcastEpisodes.findFirst({
          where: eq(schema.podcastEpisodes.id, workId),
        });
        if (!episode) return null;
        const show = await this.db.query.podcastShows.findFirst({
          where: eq(schema.podcastShows.id, episode.showId),
        });
        return {
          title: episode.title,
          subtitle: show?.title,
          href: show ? `/podcasts/${show.slug}/${episode.slug}` : undefined,
          coverUrl: coverUrl(episode.coverFileId ?? show?.coverFileId),
        };
      }
      if (workType === "live_tv_channel") {
        const channel = await this.db.query.liveTvChannels.findFirst({
          where: eq(schema.liveTvChannels.id, workId),
        });
        if (!channel) return null;
        return {
          title: channel.name,
          subtitle: "Live TV",
          href: "/tv/live",
        };
      }
      if (workType === "club") {
        const club = await this.db.query.clubs.findFirst({
          where: eq(schema.clubs.id, workId),
        });
        if (!club) return null;
        return {
          title: club.name,
          subtitle: "Club Reading Room",
          href: `/clubs/${club.id}`,
        };
      }
    } catch {
      return null;
    }
    return null;
  }
}

function readingProgressPercent(locator: unknown): number | null {
  if (typeof locator !== "object" || locator === null) return null;
  const record = locator as Record<string, unknown>;
  const raw = record.totalProgression ?? record.progression;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (raw < 0 || raw > 1) return null;
  return Math.round(raw * 100);
}

export type { PresenceSource };
