import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import type {
  PodcastBookmarkPublic,
  PodcastChapter,
  PodcastInboxStatus,
  PodcastSubscriptionPreferences,
  PodcastTranscriptCue,
} from "../../../shared/podcast-domain.js";
import type { PodcastEpisodeListItem } from "../../../shared/podcasts.js";
import type { PodcastsService } from "./service.js";
import type { PostgresSearchIndex } from "../search/index.js";
import type { CoverPipeline } from "../metadata/cover.js";
import type { FileService } from "../files/service.js";
import type { RepresentationService } from "../representations/service.js";
import {
  buildFeedAuthHeaders,
  encryptFeedAuthSecret,
  findOrCreateShowForFeedUrl,
} from "./feed-sync.js";
import { parsePodcastFeed } from "./feed-parser.js";
import {
  fetchPodcastChapters,
  fetchPodcastTranscript,
  selectBestTranscriptLink,
} from "./podcasting2.js";
import { discoverFeed } from "../subscriptions/feed.js";
import { OutboundFetchError } from "../metadata/outbound-fetch.js";
import {
  allocatePodcastShowCanonicalSlug,
  generateUniquePodcastShowId,
  pendingPodcastShowIdentity,
} from "./identity.js";
import { exportOpmlFeeds, parseOpmlFeeds } from "./opml.js";

export class PodcastDomainService {
  constructor(
    private readonly db: Database,
    private readonly podcasts: PodcastsService,
    private readonly files: FileService,
    private readonly representations: RepresentationService,
    private readonly search: PostgresSearchIndex,
    private readonly encryptionSecret: string,
    private readonly coverPipeline?: CoverPipeline,
  ) {}

  async assertCanAccessShow(userId: string, showId: string) {
    const show = await this.db.query.podcastShows.findFirst({
      where: eq(schema.podcastShows.id, showId),
    });
    if (!show) throw new NotFoundError("Podcast show not found");
    if ((show.localOwnerId || show.isPrivate) && show.localOwnerId !== userId) {
      throw new ForbiddenError("Not authorized to access this private podcast");
    }
    return show;
  }

  async assertCanAccessEpisode(userId: string, episodeId: string) {
    const ep = await this.db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.id, episodeId),
    });
    if (!ep) throw new NotFoundError("Podcast episode not found");
    const show = await this.assertCanAccessShow(userId, ep.showId);
    return { episode: ep, show };
  }

  /**
   * Subscribe to a public or private authenticated feed. Private feeds are
   * isolated to `userId` with encrypted credentials and never exposed in
   * shared search or discovery.
   */
  async subscribeFeed(
    userId: string,
    input: {
      feedUrl: string;
      isPrivate?: boolean;
      authType?: "none" | "basic" | "bearer";
      authUsername?: string;
      authSecret?: string;
      refreshIntervalMinutes?: number;
    },
  ) {
    const authType = input.authType ?? "none";
    if (authType !== "none" && !input.authSecret)
      throw new ValidationError("Feed credentials required");
    const isPrivate = Boolean(input.isPrivate) || authType !== "none";
    const encryptedAuthSecret = encryptFeedAuthSecret(
      authType,
      { username: input.authUsername, secret: input.authSecret },
      this.encryptionSecret,
    );
    const authHeaders = buildFeedAuthHeaders(
      authType,
      encryptedAuthSecret,
      this.encryptionSecret,
    );

    let response;
    let parsedTitle = "Untitled Podcast";
    try {
      response = await discoverFeed(input.feedUrl, authHeaders);
      if (response.status < 200 || response.status >= 300) {
        throw new ValidationError(`Feed fetch failed: HTTP ${response.status}`);
      }
      const parsed = await parsePodcastFeed(response.body);
      parsedTitle = parsed.title;
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      if (err instanceof OutboundFetchError) {
        throw new ValidationError(err.message);
      }
      throw new ValidationError("Could not fetch or parse podcast feed");
    }

    const { showId, feedId, created } = await findOrCreateShowForFeedUrl(
      this.db,
      response.feedUrl,
      parsedTitle,
      this.search,
      {
        isPrivate,
        ownerUserId: isPrivate ? userId : undefined,
        authType,
        encryptedAuthSecret,
        refreshIntervalMinutes: input.refreshIntervalMinutes,
      },
    );

    await this.db
      .insert(schema.podcastSubscriptions)
      .values({ userId, showId })
      .onConflictDoNothing();

    if (created || authType !== "none")
      await this.podcasts.syncSource(feedId, false, response);

    return this.podcasts.getShowDetailById(showId, userId);
  }

  /** Create a local/feedless podcast show (for imported audio or defunct feeds). */
  async createLocalShow(
    userId: string,
    input: {
      title: string;
      author?: string;
      description?: string;
      showType?: "episodic" | "serial";
      categories?: string[];
    },
  ) {
    const id = await generateUniquePodcastShowId(this.db);
    const canonicalSlug = await allocatePodcastShowCanonicalSlug(
      this.db,
      input.title,
    );
    const identity = canonicalSlug
      ? { id, slug: canonicalSlug, slugStatus: "canonical" as const }
      : pendingPodcastShowIdentity(id);

    await this.db.insert(schema.podcastShows).values({
      id: identity.id,
      slug: identity.slug,
      slugStatus: identity.slugStatus,
      localOwnerId: userId,
      isPrivate: false,
      title: input.title,
      author: input.author ?? null,
      description: input.description ?? null,
      showType: input.showType ?? "episodic",
      categoriesJson: input.categories ?? [],
    });

    await this.db
      .insert(schema.podcastSubscriptions)
      .values({ userId, showId: id })
      .onConflictDoNothing();

    return this.podcasts.getShowDetailById(id, userId);
  }

  async updateSubscriptionPreferences(
    userId: string,
    showId: string,
    patch: Partial<PodcastSubscriptionPreferences>,
  ): Promise<PodcastSubscriptionPreferences> {
    await this.assertCanAccessShow(userId, showId);
    const existing = await this.db.query.podcastSubscriptions.findFirst({
      where: and(
        eq(schema.podcastSubscriptions.userId, userId),
        eq(schema.podcastSubscriptions.showId, showId),
      ),
    });
    if (!existing) {
      throw new NotFoundError("Not subscribed to this podcast");
    }

    const updated = {
      autoDownloadMode:
        patch.autoDownloadMode ??
        (existing.autoDownloadMode as PodcastSubscriptionPreferences["autoDownloadMode"]),
      keepLatestCount: patch.keepLatestCount ?? existing.keepLatestCount,
      deleteAfterPlayed: patch.deleteAfterPlayed ?? existing.deleteAfterPlayed,
      notifyReleases: patch.notifyReleases ?? existing.notifyReleases,
      autoQueue: patch.autoQueue ?? existing.autoQueue,
      playbackSpeedOverride:
        patch.playbackSpeedOverride !== undefined
          ? patch.playbackSpeedOverride
          : existing.playbackSpeedOverride,
      customSortOrder:
        patch.customSortOrder !== undefined
          ? patch.customSortOrder
          : (existing.customSortOrder as "newest" | "oldest" | null),
    };

    await this.db
      .update(schema.podcastSubscriptions)
      .set(updated)
      .where(
        and(
          eq(schema.podcastSubscriptions.userId, userId),
          eq(schema.podcastSubscriptions.showId, showId),
        ),
      );

    return updated;
  }

  /** Independent per-user episode inbox/archive/saved/manual-completion state. */
  async updateEpisodeUserState(
    userId: string,
    episodeId: string,
    patch: {
      inboxStatus?: PodcastInboxStatus;
      saved?: boolean;
      markCompleted?: boolean;
    },
  ) {
    const { episode } = await this.assertCanAccessEpisode(userId, episodeId);
    const existing = await this.db.query.podcastEpisodeUserState.findFirst({
      where: and(
        eq(schema.podcastEpisodeUserState.userId, userId),
        eq(schema.podcastEpisodeUserState.episodeId, episodeId),
      ),
    });

    const now = new Date();
    const inboxStatus: PodcastInboxStatus = patch.markCompleted
      ? "played"
      : (patch.inboxStatus ??
        (existing?.inboxStatus as PodcastInboxStatus | undefined) ??
        "new");
    const saved = patch.saved ?? existing?.saved ?? false;
    const manualCompletedAt = patch.markCompleted
      ? now
      : patch.inboxStatus === "new"
        ? null
        : (existing?.manualCompletedAt ?? null);
    const archivedAt =
      inboxStatus === "archived"
        ? (existing?.archivedAt ?? now)
        : patch.inboxStatus
          ? null
          : (existing?.archivedAt ?? null);

    await this.db
      .insert(schema.podcastEpisodeUserState)
      .values({
        userId,
        episodeId,
        inboxStatus,
        saved,
        manualCompletedAt,
        archivedAt,
        playCount: patch.markCompleted
          ? (existing?.playCount ?? 0) + 1
          : (existing?.playCount ?? 0),
        lastPlayedAt: patch.markCompleted
          ? now
          : (existing?.lastPlayedAt ?? null),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.podcastEpisodeUserState.userId,
          schema.podcastEpisodeUserState.episodeId,
        ],
        set: {
          inboxStatus,
          saved,
          manualCompletedAt,
          archivedAt,
          playCount: patch.markCompleted
            ? (existing?.playCount ?? 0) + 1
            : (existing?.playCount ?? 0),
          lastPlayedAt: patch.markCompleted
            ? now
            : (existing?.lastPlayedAt ?? null),
          updatedAt: now,
        },
      });

    if (patch.markCompleted) {
      await this.logListeningEvent(userId, episode.id, {
        actualListenedSeconds: 0,
        mediaPositionSeconds: episode.durationSeconds ?? 0,
        completed: true,
        source: "manual",
        actionType: "complete",
      });
    }

    return {
      episodeId,
      inboxStatus,
      saved,
      manualCompletedAt: manualCompletedAt?.toISOString() ?? null,
      archivedAt: archivedAt?.toISOString() ?? null,
    };
  }

  /**
   * Record a listening event tracking actual wall-clock listening duration
   * separately from media position, supporting repeats, rewinds, and idempotent
   * client action sync.
   */
  async logListeningEvent(
    userId: string,
    episodeId: string,
    input: {
      actualListenedSeconds: number;
      mediaPositionSeconds?: number;
      completed?: boolean;
      source?: "web" | "gpodder" | "manual";
      actionType?: "play" | "complete" | "rewind";
      clientActionId?: string;
      playedAt?: string;
    },
  ) {
    const { episode } = await this.assertCanAccessEpisode(userId, episodeId);

    if (input.clientActionId) {
      const dup = await this.db.query.consumptionSessions.findFirst({
        where: and(
          eq(schema.consumptionSessions.userId, userId),
          eq(schema.consumptionSessions.mediaType, "podcasts"),
          eq(schema.consumptionSessions.externalRecordId, input.clientActionId),
        ),
      });
      if (dup) {
        const orig = (dup.originalValuesJson ?? {}) as {
          showId?: string;
          mediaPositionSeconds?: number;
        };
        return {
          id: dup.id,
          episodeId: dup.workId,
          showId: orig.showId ?? episode.showId,
          playedAt: (dup.endedAt ?? dup.startedAt).toISOString(),
          actualListenedSeconds: dup.activeDurationSeconds ?? 0,
          mediaPositionSeconds: orig.mediaPositionSeconds ?? 0,
          completed: dup.completedDuringSession,
          deduplicated: true,
        };
      }
    }

    const id = generateId();
    const playedAt = input.playedAt ? new Date(input.playedAt) : new Date();
    const completed = Boolean(input.completed);
    const mediaPos = input.mediaPositionSeconds ?? 0;
    const actionType = input.actionType ?? (completed ? "complete" : "play");

    await this.db.insert(schema.consumptionSessions).values({
      id,
      userId,
      mediaType: "podcasts",
      workType: "podcast_episode",
      workId: episode.id,
      status: "ended",
      startedAt: new Date(
        playedAt.getTime() - input.actualListenedSeconds * 1000,
      ),
      endedAt: playedAt,
      elapsedSeconds: input.actualListenedSeconds,
      activeDurationSeconds: input.actualListenedSeconds,
      contentDurationConsumedSeconds: input.actualListenedSeconds,
      intervalPrecision: "unknown",
      endingLocatorJson: {
        type: "temporal",
        positionSeconds: mediaPos,
        ...(episode.durationSeconds != null
          ? { durationSeconds: episode.durationSeconds }
          : {}),
      },
      completedDuringSession: completed,
      sourceType: input.source ?? "web",
      externalRecordId: input.clientActionId ?? null,
      provenance: "observed",
      originalValuesJson: {
        showId: episode.showId,
        mediaPositionSeconds: mediaPos,
        durationSeconds: episode.durationSeconds,
        actionType,
      },
    });

    // Update independent episode triage state without losing history on rewinds/repeats
    const existingState = await this.db.query.podcastEpisodeUserState.findFirst(
      {
        where: and(
          eq(schema.podcastEpisodeUserState.userId, userId),
          eq(schema.podcastEpisodeUserState.episodeId, episode.id),
        ),
      },
    );

    const nextStatus: PodcastInboxStatus = completed
      ? "played"
      : input.actionType === "rewind"
        ? "in_progress"
        : existingState?.inboxStatus === "archived"
          ? "archived"
          : "in_progress";

    await this.db
      .insert(schema.podcastEpisodeUserState)
      .values({
        userId,
        episodeId: episode.id,
        inboxStatus: nextStatus,
        saved: existingState?.saved ?? false,
        playCount: (existingState?.playCount ?? 0) + (completed ? 1 : 0),
        lastPlayedAt: playedAt,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          schema.podcastEpisodeUserState.userId,
          schema.podcastEpisodeUserState.episodeId,
        ],
        set: {
          inboxStatus: nextStatus,
          playCount: (existingState?.playCount ?? 0) + (completed ? 1 : 0),
          lastPlayedAt: playedAt,
          updatedAt: new Date(),
        },
      });

    // Trigger bounded retention if episode completed
    if (completed) {
      await this.enforceRetentionForShow(episode.showId).catch(() => {});
    }

    return {
      id,
      episodeId: episode.id,
      showId: episode.showId,
      playedAt: playedAt.toISOString(),
      actualListenedSeconds: input.actualListenedSeconds,
      mediaPositionSeconds: mediaPos,
      completed,
      deduplicated: false,
    };
  }

  /** Inbox: unplayed / in-progress episodes across user's subscribed shows. */
  async listInboxEpisodes(
    userId: string,
    options: {
      status?: "inbox" | "saved" | "archived" | "downloaded";
      limit?: number;
    } = {},
  ): Promise<PodcastEpisodeListItem[]> {
    const subs = await this.db
      .select({ showId: schema.podcastSubscriptions.showId })
      .from(schema.podcastSubscriptions)
      .where(eq(schema.podcastSubscriptions.userId, userId));
    if (subs.length === 0) return [];
    const showIds = subs.map((s) => s.showId);

    const [shows, episodes, states, progressRows, favRows] = await Promise.all([
      this.db
        .select()
        .from(schema.podcastShows)
        .where(inArray(schema.podcastShows.id, showIds)),
      this.db
        .select()
        .from(schema.podcastEpisodes)
        .where(
          and(
            inArray(schema.podcastEpisodes.showId, showIds),
            isNull(schema.podcastEpisodes.unavailableAt),
          ),
        )
        .orderBy(desc(schema.podcastEpisodes.publishedAt))
        .limit(250),
      this.db
        .select()
        .from(schema.podcastEpisodeUserState)
        .where(eq(schema.podcastEpisodeUserState.userId, userId)),
      this.db
        .select()
        .from(schema.representationProgress)
        .where(
          and(
            eq(schema.representationProgress.userId, userId),
            eq(schema.representationProgress.workType, "podcast_episode"),
          ),
        ),
      this.db
        .select({ subjectId: schema.userFavorites.subjectId })
        .from(schema.userFavorites)
        .where(
          and(
            eq(schema.userFavorites.userId, userId),
            eq(schema.userFavorites.subjectType, "podcast_episode"),
          ),
        ),
    ]);

    const showMap = new Map(shows.map((s) => [s.id, s]));
    const stateMap = new Map(states.map((s) => [s.episodeId, s]));
    const favSet = new Set(favRows.map((f) => f.subjectId));
    const posMap = new Map<string, number>();
    for (const p of progressRows) {
      const prov = p.nativeProvenanceJson as {
        rawValue?: { positionSeconds?: number };
      } | null;
      const loc = (prov?.rawValue ?? p.locatorJson) as {
        positionSeconds?: number;
      } | null;
      if (loc && typeof loc.positionSeconds === "number") {
        posMap.set(p.workId, loc.positionSeconds);
      }
    }

    const mode = options.status ?? "inbox";
    const items: PodcastEpisodeListItem[] = [];
    for (const ep of episodes) {
      const show = showMap.get(ep.showId);
      if (!show) continue;
      const st = stateMap.get(ep.id);
      const inboxStatus: PodcastInboxStatus =
        (st?.inboxStatus as PodcastInboxStatus | undefined) ?? "new";
      const saved = Boolean(st?.saved);

      if (
        mode === "inbox" &&
        (inboxStatus === "played" || inboxStatus === "archived")
      ) {
        continue;
      }
      if (mode === "saved" && !saved) continue;
      if (mode === "archived" && inboxStatus !== "archived") continue;
      if (mode === "downloaded" && ep.prepareStatus !== "ready") continue;

      items.push({
        id: ep.id,
        showId: show.id,
        showSlug: show.slug,
        showTitle: show.title,
        slug: ep.slug,
        title: ep.title,
        description: ep.description ?? undefined,
        publishedAt: ep.publishedAt?.toISOString(),
        durationSeconds: ep.durationSeconds ?? undefined,
        episodeNumber: ep.episodeNumber ?? undefined,
        seasonNumber: ep.seasonNumber ?? undefined,
        episodeType: (ep.episodeType as "full" | "trailer" | "bonus") ?? "full",
        mediaStorageKind:
          (ep.mediaStorageKind as "remote" | "cached" | "managed" | "local") ??
          "remote",
        coverFileId: ep.coverFileId ?? show.coverFileId ?? undefined,
        prepareStatus:
          ep.prepareStatus as PodcastEpisodeListItem["prepareStatus"],
        representationId: ep.representationId ?? undefined,
        hasChapters: Boolean(
          ep.chaptersUrl || (ep.chaptersJson?.length ?? 0) > 0,
        ),
        hasTranscript: Boolean(
          (ep.transcriptsJson?.length ?? 0) > 0 || ep.transcriptText,
        ),
        liveStatus:
          (ep.liveStatus as PodcastEpisodeListItem["liveStatus"]) ?? "none",
        inboxStatus,
        saved,
        favorite: favSet.has(ep.id),
        positionSeconds: posMap.get(ep.id),
        playCount: st?.playCount ?? 0,
      });

      if (items.length >= (options.limit ?? 60)) break;
    }

    return items;
  }

  /** Lazy fetch & cache Podcasting 2.0 JSON Chapters. */
  async getOrFetchChapters(
    userId: string,
    episodeId: string,
    forceRefresh = false,
  ): Promise<PodcastChapter[]> {
    const { episode } = await this.assertCanAccessEpisode(userId, episodeId);
    if (
      !forceRefresh &&
      episode.chaptersJson &&
      episode.chaptersJson.length > 0
    ) {
      return episode.chaptersJson;
    }
    if (!episode.chaptersUrl) return episode.chaptersJson ?? [];

    const feed = await this.db.query.podcastFeeds.findFirst({
      where: eq(schema.podcastFeeds.showId, episode.showId),
    });
    const authHeaders = feed
      ? buildFeedAuthHeaders(
          feed.authType,
          feed.encryptedAuthSecret,
          this.encryptionSecret,
        )
      : {};

    const chapters = await fetchPodcastChapters(
      episode.chaptersUrl,
      authHeaders,
    );
    await this.db
      .update(schema.podcastEpisodes)
      .set({ chaptersJson: chapters, updatedAt: new Date() })
      .where(eq(schema.podcastEpisodes.id, episode.id));
    return chapters;
  }

  /** Lazy fetch & cache Podcasting 2.0 Transcript cues + searchable text. */
  async getOrFetchTranscript(
    userId: string,
    episodeId: string,
    forceRefresh = false,
  ): Promise<{ cues: PodcastTranscriptCue[]; plainText: string | null }> {
    const { episode } = await this.assertCanAccessEpisode(userId, episodeId);
    if (
      !forceRefresh &&
      ((episode.transcriptCuesJson && episode.transcriptCuesJson.length > 0) ||
        episode.transcriptText)
    ) {
      return {
        cues: episode.transcriptCuesJson ?? [],
        plainText: episode.transcriptText ?? null,
      };
    }

    const best = selectBestTranscriptLink(episode.transcriptsJson ?? []);
    if (!best) return { cues: [], plainText: null };

    const feed = await this.db.query.podcastFeeds.findFirst({
      where: eq(schema.podcastFeeds.showId, episode.showId),
    });
    const authHeaders = feed
      ? buildFeedAuthHeaders(
          feed.authType,
          feed.encryptedAuthSecret,
          this.encryptionSecret,
        )
      : {};

    const { cues, plainText } = await fetchPodcastTranscript(best, authHeaders);
    await this.db
      .update(schema.podcastEpisodes)
      .set({
        transcriptCuesJson: cues,
        transcriptText: plainText,
        updatedAt: new Date(),
      })
      .where(eq(schema.podcastEpisodes.id, episode.id));
    return { cues, plainText };
  }

  // --- Timestamped Episode Bookmarks ---

  async listBookmarks(
    userId: string,
    episodeId: string,
  ): Promise<PodcastBookmarkPublic[]> {
    await this.assertCanAccessEpisode(userId, episodeId);
    const rows = await this.db
      .select()
      .from(schema.userBookmarks)
      .where(
        and(
          eq(schema.userBookmarks.userId, userId),
          eq(schema.userBookmarks.subjectType, "podcast_episode"),
          eq(schema.userBookmarks.subjectId, episodeId),
        ),
      )
      .orderBy(asc(schema.userBookmarks.createdAt));
    return rows
      .map((r) => {
        const loc = r.locatorJson as {
          positionSeconds?: number;
          note?: string | null;
        };
        return {
          id: r.id,
          episodeId: r.subjectId,
          positionSeconds: Number(loc.positionSeconds ?? 0),
          title: r.label,
          note: typeof loc.note === "string" ? loc.note : null,
          createdAt: r.createdAt.toISOString(),
        };
      })
      .sort((a, b) => a.positionSeconds - b.positionSeconds);
  }

  async createBookmark(
    userId: string,
    episodeId: string,
    input: { positionSeconds: number; title?: string; note?: string },
  ): Promise<PodcastBookmarkPublic> {
    await this.assertCanAccessEpisode(userId, episodeId);
    const id = generateId();
    const now = new Date();
    await this.db.insert(schema.userBookmarks).values({
      id,
      userId,
      subjectType: "podcast_episode",
      subjectId: episodeId,
      label: input.title ?? null,
      locatorJson: {
        type: "temporal",
        positionSeconds: input.positionSeconds,
        ...(input.note ? { note: input.note } : {}),
      },
      createdAt: now,
    });
    return {
      id,
      episodeId,
      positionSeconds: input.positionSeconds,
      title: input.title ?? null,
      note: input.note ?? null,
      createdAt: now.toISOString(),
    };
  }

  async deleteBookmark(userId: string, bookmarkId: string): Promise<void> {
    const deleted = await this.db
      .delete(schema.userBookmarks)
      .where(
        and(
          eq(schema.userBookmarks.id, bookmarkId),
          eq(schema.userBookmarks.userId, userId),
          eq(schema.userBookmarks.subjectType, "podcast_episode"),
        ),
      )
      .returning({ id: schema.userBookmarks.id });
    if (deleted.length === 0) {
      throw new NotFoundError("Bookmark not found");
    }
  }

  // --- Persistent Podcast Up Next Queue (distinct from Music Queue) ---

  async getQueue(userId: string): Promise<PodcastEpisodeListItem[]> {
    const rows = await this.db
      .select({
        queueItem: schema.podcastQueueItems,
        episode: schema.podcastEpisodes,
        show: schema.podcastShows,
      })
      .from(schema.podcastQueueItems)
      .innerJoin(
        schema.podcastEpisodes,
        eq(schema.podcastQueueItems.episodeId, schema.podcastEpisodes.id),
      )
      .innerJoin(
        schema.podcastShows,
        eq(schema.podcastEpisodes.showId, schema.podcastShows.id),
      )
      .where(eq(schema.podcastQueueItems.userId, userId))
      .orderBy(asc(schema.podcastQueueItems.position));

    return rows.map(({ episode, show }) => ({
      id: episode.id,
      showId: show.id,
      showSlug: show.slug,
      showTitle: show.title,
      slug: episode.slug,
      title: episode.title,
      description: episode.description ?? undefined,
      publishedAt: episode.publishedAt?.toISOString(),
      durationSeconds: episode.durationSeconds ?? undefined,
      episodeNumber: episode.episodeNumber ?? undefined,
      seasonNumber: episode.seasonNumber ?? undefined,
      coverFileId: episode.coverFileId ?? show.coverFileId ?? undefined,
      prepareStatus:
        episode.prepareStatus as PodcastEpisodeListItem["prepareStatus"],
      representationId: episode.representationId ?? undefined,
      hasChapters: Boolean(
        episode.chaptersUrl || (episode.chaptersJson?.length ?? 0) > 0,
      ),
      hasTranscript: Boolean(
        (episode.transcriptsJson?.length ?? 0) > 0 || episode.transcriptText,
      ),
    }));
  }

  async enqueueEpisode(
    userId: string,
    episodeId: string,
    placement: "next" | "end" = "end",
  ): Promise<PodcastEpisodeListItem[]> {
    await this.assertCanAccessEpisode(userId, episodeId);
    const existing = await this.db
      .select()
      .from(schema.podcastQueueItems)
      .where(eq(schema.podcastQueueItems.userId, userId))
      .orderBy(asc(schema.podcastQueueItems.position));

    const filtered = existing.filter((r) => r.episodeId !== episodeId);
    const nextOrder =
      placement === "next"
        ? [episodeId, ...filtered.map((r) => r.episodeId)]
        : [...filtered.map((r) => r.episodeId), episodeId];

    return this.reorderQueue(userId, nextOrder);
  }

  async reorderQueue(
    userId: string,
    episodeIds: string[],
  ): Promise<PodcastEpisodeListItem[]> {
    const uniqueIds = [...new Set(episodeIds)];
    for (const epId of uniqueIds) {
      await this.assertCanAccessEpisode(userId, epId);
    }
    await this.db
      .delete(schema.podcastQueueItems)
      .where(eq(schema.podcastQueueItems.userId, userId));

    if (uniqueIds.length > 0) {
      await this.db.insert(schema.podcastQueueItems).values(
        uniqueIds.map((epId, idx) => ({
          id: generateId(),
          userId,
          episodeId: epId,
          position: idx,
        })),
      );
    }
    return this.getQueue(userId);
  }

  async removeFromQueue(userId: string, episodeId: string): Promise<void> {
    await this.db
      .delete(schema.podcastQueueItems)
      .where(
        and(
          eq(schema.podcastQueueItems.userId, userId),
          eq(schema.podcastQueueItems.episodeId, episodeId),
        ),
      );
  }

  // --- OPML 2.0 Portability ---

  async exportOpmlForUser(userId: string, includePrivate = false) {
    const rows = await this.db
      .select({
        show: schema.podcastShows,
        feed: schema.podcastFeeds,
      })
      .from(schema.podcastSubscriptions)
      .innerJoin(
        schema.podcastShows,
        eq(schema.podcastSubscriptions.showId, schema.podcastShows.id),
      )
      .innerJoin(
        schema.podcastFeeds,
        eq(schema.podcastFeeds.showId, schema.podcastShows.id),
      )
      .where(eq(schema.podcastSubscriptions.userId, userId));

    return exportOpmlFeeds(
      rows.map(({ show, feed }) => ({
        title: show.title,
        feedUrl: feed.feedUrl,
        websiteUrl: show.websiteUrl,
        category: show.categoriesJson?.[0] ?? null,
        isPrivate: show.isPrivate || feed.ownerUserId !== null,
      })),
      { includePrivate },
    );
  }

  async importOpmlForUser(
    userId: string,
    xml: string,
    options: { importAsPrivate?: boolean; skipLiveFetch?: boolean } = {},
  ): Promise<{
    added: number;
    alreadySubscribed: number;
    failed: Array<{ title: string; feedUrl: string; error: string }>;
  }> {
    const entries = parseOpmlFeeds(xml);
    let added = 0;
    let alreadySubscribed = 0;
    const failed: Array<{ title: string; feedUrl: string; error: string }> = [];

    for (const entry of entries) {
      try {
        const existingFeed = await this.db.query.podcastFeeds.findFirst({
          where: options.importAsPrivate
            ? and(
                eq(schema.podcastFeeds.feedUrl, entry.feedUrl),
                eq(schema.podcastFeeds.ownerUserId, userId),
              )
            : and(
                eq(schema.podcastFeeds.feedUrl, entry.feedUrl),
                isNull(schema.podcastFeeds.ownerUserId),
              ),
        });

        if (existingFeed?.showId) {
          const sub = await this.db.query.podcastSubscriptions.findFirst({
            where: and(
              eq(schema.podcastSubscriptions.userId, userId),
              eq(schema.podcastSubscriptions.showId, existingFeed.showId),
            ),
          });
          if (sub) {
            alreadySubscribed++;
            continue;
          }
          await this.db
            .insert(schema.podcastSubscriptions)
            .values({ userId, showId: existingFeed.showId })
            .onConflictDoNothing();
          added++;
          continue;
        }

        if (options.skipLiveFetch) {
          const { showId } = await findOrCreateShowForFeedUrl(
            this.db,
            entry.feedUrl,
            entry.title,
            this.search,
            {
              isPrivate: Boolean(options.importAsPrivate),
              ownerUserId: options.importAsPrivate ? userId : undefined,
            },
          );
          await this.db
            .insert(schema.podcastSubscriptions)
            .values({ userId, showId })
            .onConflictDoNothing();
          added++;
        } else {
          await this.subscribeFeed(userId, {
            feedUrl: entry.feedUrl,
            isPrivate: Boolean(options.importAsPrivate),
          });
          added++;
        }
      } catch (err) {
        failed.push({
          title: entry.title,
          feedUrl: entry.feedUrl,
          error: err instanceof Error ? err.message : "Import failed",
        });
      }
    }

    return { added, alreadySubscribed, failed };
  }

  /**
   * Server-side temporary cache retention enforcement:
   * - ONLY ever trims `media_storage_kind = 'cached'` remote enclosures.
   * - NEVER deletes `'local'` or `'managed'` files.
   * - NEVER deletes an episode saved/pinned or actively in-progress by ANY authorized user.
   * - Respects the most conservative `keepLatestCount` across all active subscribers.
   */
  async enforceRetentionForShow(
    showId: string,
  ): Promise<{ trimmedCount: number }> {
    const subs = await this.db
      .select()
      .from(schema.podcastSubscriptions)
      .where(eq(schema.podcastSubscriptions.showId, showId));
    if (subs.length === 0) return { trimmedCount: 0 };

    const maxKeep = Math.max(...subs.map((s) => s.keepLatestCount ?? 3));
    const allWantDeletePlayed = subs.every((s) => s.deleteAfterPlayed);

    const cachedEpisodes = await this.db
      .select()
      .from(schema.podcastEpisodes)
      .where(
        and(
          eq(schema.podcastEpisodes.showId, showId),
          eq(schema.podcastEpisodes.mediaStorageKind, "cached"),
          eq(schema.podcastEpisodes.prepareStatus, "ready"),
        ),
      )
      .orderBy(desc(schema.podcastEpisodes.publishedAt));

    if (cachedEpisodes.length === 0) return { trimmedCount: 0 };
    const epIds = cachedEpisodes.map((e) => e.id);

    const [states, queueRows] = await Promise.all([
      this.db
        .select()
        .from(schema.podcastEpisodeUserState)
        .where(inArray(schema.podcastEpisodeUserState.episodeId, epIds)),
      this.db
        .select({ episodeId: schema.podcastQueueItems.episodeId })
        .from(schema.podcastQueueItems)
        .where(inArray(schema.podcastQueueItems.episodeId, epIds)),
    ]);

    const protectedIds = new Set<string>(queueRows.map((q) => q.episodeId));
    const statesByEp = new Map<string, typeof states>();
    for (const st of states) {
      if (st.saved || st.inboxStatus === "in_progress") {
        protectedIds.add(st.episodeId);
      }
      const list = statesByEp.get(st.episodeId) ?? [];
      list.push(st);
      statesByEp.set(st.episodeId, list);
    }

    let trimmedCount = 0;
    for (let idx = 0; idx < cachedEpisodes.length; idx++) {
      const ep = cachedEpisodes[idx]!;
      if (protectedIds.has(ep.id) || !ep.representationId) continue;

      const epStates = statesByEp.get(ep.id) ?? [];
      const allSubscribersPlayed =
        allWantDeletePlayed &&
        subs.length > 0 &&
        subs.every((sub) =>
          epStates.some(
            (st) =>
              st.userId === sub.userId &&
              (st.inboxStatus === "played" || st.inboxStatus === "archived"),
          ),
        );

      const exceedsKeepLatest = idx >= maxKeep;
      if (!allSubscribersPlayed && !exceedsKeepLatest) continue;

      const links = await this.representations.listFilesForRepresentation(
        ep.representationId,
      );
      await this.db
        .update(schema.podcastEpisodes)
        .set({
          representationId: null,
          mediaStorageKind: "remote",
          prepareStatus: "none",
          updatedAt: new Date(),
        })
        .where(eq(schema.podcastEpisodes.id, ep.id));

      for (const link of links) {
        await this.files.deleteFile(link.fileId).catch(() => {});
      }
      trimmedCount++;
    }

    return { trimmedCount };
  }

  /** Listening history across subscribed & unsubscribed shows (history survives unsubscribe!). */
  async listListeningHistory(userId: string, limit = 50) {
    const rows = await this.db
      .select({
        event: schema.consumptionSessions,
        episode: schema.podcastEpisodes,
        show: schema.podcastShows,
      })
      .from(schema.consumptionSessions)
      .innerJoin(
        schema.podcastEpisodes,
        eq(schema.consumptionSessions.workId, schema.podcastEpisodes.id),
      )
      .innerJoin(
        schema.podcastShows,
        eq(schema.podcastEpisodes.showId, schema.podcastShows.id),
      )
      .where(
        and(
          eq(schema.consumptionSessions.userId, userId),
          eq(schema.consumptionSessions.mediaType, "podcasts"),
          eq(schema.consumptionSessions.workType, "podcast_episode"),
          isNull(schema.consumptionSessions.dismissedAt),
          or(
            isNull(schema.podcastShows.localOwnerId),
            eq(schema.podcastShows.localOwnerId, userId),
          ),
        ),
      )
      .orderBy(desc(schema.consumptionSessions.endedAt))
      .limit(limit);

    return rows.map(({ event, episode, show }) => {
      const orig = (event.originalValuesJson ?? {}) as {
        mediaPositionSeconds?: number;
        durationSeconds?: number | null;
        actionType?: string;
      };
      return {
        id: event.id,
        showId: show.id,
        showSlug: show.slug,
        showTitle: show.title,
        episodeId: episode.id,
        episodeSlug: episode.slug,
        episodeTitle: episode.title,
        coverFileId: episode.coverFileId ?? show.coverFileId,
        playedAt: (event.endedAt ?? event.startedAt).toISOString(),
        actualListenedSeconds: event.activeDurationSeconds ?? 0,
        mediaPositionSeconds: orig.mediaPositionSeconds ?? 0,
        durationSeconds: orig.durationSeconds ?? episode.durationSeconds,
        completed: event.completedDuringSession,
        source: event.sourceType,
        actionType:
          orig.actionType ??
          (event.completedDuringSession ? "complete" : "play"),
      };
    });
  }
}
