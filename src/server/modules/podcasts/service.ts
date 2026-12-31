import { eq, and, desc, asc, ilike, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  NotFoundError,
  ValidationError,
  ForbiddenError,
} from "../../../shared/errors.js";
import { isPlaybackProgressLocator } from "../../../shared/progress-locator.js";
import type {
  PodcastContinueListeningItem,
  PodcastEpisodeDetail,
  PodcastEpisodeListItem,
  PodcastEpisodeListQuery,
  PodcastListQuery,
  PodcastPrepareResult,
  PodcastShowDetail,
  PodcastShowListItem,
} from "../../../shared/podcasts.js";
import type { RepresentationService } from "../representations/service.js";
import type { FileService } from "../files/service.js";
import type { PostgresSearchIndex } from "../search/index.js";
import type { JobService } from "../jobs/service.js";
import type { CoverPipeline } from "../metadata/cover.js";
import { JOB_TYPES } from "../jobs/types.js";
import { OutboundFetchError } from "../metadata/outbound-fetch.js";
import { plainTextFromHtml } from "../../../shared/plain-text.js";
import { discoverFeed } from "../subscriptions/feed.js";
import { listDueSources } from "../subscriptions/sync.js";
import type { NotificationService } from "../notifications/service.js";
import { parsePodcastFeed } from "./feed-parser.js";
import { findOrCreateShowForFeedUrl, runPodcastFeedSync } from "./feed-sync.js";
import { runPodcastEnclosureFetch } from "./enclosure.js";
import { getPodcastShowBySlug } from "./identity.js";
import {
  MIN_ENCLOSURE_BYTES,
  validateEnclosureAudio,
} from "./enclosure-validation.js";

const prepareWaiters = new Map<string, Promise<void>>();

function podcastFeedFetchErrorMessage(err: OutboundFetchError): string {
  switch (err.code) {
    case "size":
      return "This podcast feed is too large to import";
    case "timeout":
      return "Timed out while fetching the podcast feed";
    case "redirect":
      return "Podcast feed redirects are not supported; use the final feed URL";
    case "scheme":
      return "Only HTTPS podcast feed URLs are supported";
    case "hostname":
    case "ip":
    case "dns":
      return "This podcast feed URL is not allowed";
    default:
      return err.message || "Could not fetch podcast feed";
  }
}

async function fetchPodcastFeed(feedUrl: string) {
  try {
    const response = await discoverFeed(feedUrl);
    if (response.status < 200 || response.status >= 300) {
      throw new ValidationError(`Feed fetch failed: HTTP ${response.status}`);
    }
    return response;
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    if (err instanceof OutboundFetchError) {
      throw new ValidationError(podcastFeedFetchErrorMessage(err));
    }
    throw err;
  }
}

export class PodcastsService {
  private jobs: JobService | undefined;
  private coverPipeline: CoverPipeline | undefined;
  private encryptionSecret: string | undefined;

  constructor(
    private readonly db: Database,
    private readonly representations: RepresentationService,
    private readonly files: FileService,
    private readonly search: PostgresSearchIndex,
  ) {}

  setJobService(jobs: JobService) {
    this.jobs = jobs;
  }

  setCoverPipeline(cover: CoverPipeline) {
    this.coverPipeline = cover;
  }

  setEncryptionSecret(secret: string) {
    this.encryptionSecret = secret;
  }

  async getShow(id: string) {
    const show = await this.db.query.podcastShows.findFirst({
      where: eq(schema.podcastShows.id, id),
    });
    if (!show) throw new NotFoundError("Podcast show not found");
    return show;
  }

  async listShelfSummariesForUser(
    userId: string,
    subjectType: "podcast" | "podcast_episode",
    subjectIds: string[],
  ) {
    if (subjectIds.length === 0) return [];
    if (subjectType === "podcast") {
      const { rows } = await this.db.$client.query<{
        id: string;
        title: string;
        slug: string;
        cover_file_id: string | null;
        author: string | null;
      }>(
        `SELECT show.id, show.title, show.slug, show.cover_file_id, show.author
         FROM podcast_shows show
         WHERE show.id=ANY($2::varchar[])
           AND (show.local_owner_id IS NULL OR show.local_owner_id=$1)`,
        [userId, subjectIds],
      );
      return rows.map((row) => ({
        subjectType,
        subjectId: row.id,
        title: row.title,
        slug: row.slug,
        coverFileId: row.cover_file_id,
        creatorNames: row.author ? [row.author] : [],
        href: `/podcasts/${row.slug}`,
      }));
    }
    const { rows } = await this.db.$client.query<{
      id: string;
      title: string;
      slug: string;
      cover_file_id: string | null;
      show_cover_file_id: string | null;
      show_slug: string;
    }>(
      `SELECT episode.id, episode.title, episode.slug, episode.cover_file_id,
          show.cover_file_id AS show_cover_file_id, show.slug AS show_slug
       FROM podcast_episodes episode
       JOIN podcast_shows show ON show.id=episode.show_id
       WHERE episode.id=ANY($2::uuid[]) AND episode.unavailable_at IS NULL
         AND (show.local_owner_id IS NULL OR show.local_owner_id=$1)`,
      [userId, subjectIds],
    );
    return rows.map((row) => ({
      subjectType,
      subjectId: row.id,
      title: row.title,
      slug: row.slug,
      coverFileId: row.cover_file_id ?? row.show_cover_file_id,
      href: `/podcasts/${row.show_slug}/${row.slug}`,
    }));
  }

  private requireShowAccess(
    show: typeof schema.podcastShows.$inferSelect,
    userId?: string,
  ) {
    if ((show.localOwnerId || show.isPrivate) && show.localOwnerId !== userId)
      throw new ForbiddenError(
        "Private or local podcast is not in your library",
      );
  }
  async getShowByRef(ref: string, userId?: string) {
    const show = await getPodcastShowBySlug(this.db, ref);
    this.requireShowAccess(show, userId);
    return show;
  }

  async getEpisode(showId: string, episodeRef: string) {
    const episode = await this.db.query.podcastEpisodes.findFirst({
      where: and(
        eq(schema.podcastEpisodes.showId, showId),
        eq(schema.podcastEpisodes.slug, episodeRef),
      ),
    });
    if (!episode) throw new NotFoundError("Podcast episode not found");
    return episode;
  }

  async episodeExistsInCatalog(episodeId: string): Promise<boolean> {
    const episode = await this.db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.id, episodeId),
    });
    return episode != null && episode.unavailableAt == null;
  }

  async findEpisodeIdForRepresentation(
    representationId: string,
  ): Promise<string | null> {
    const episode = await this.db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.representationId, representationId),
    });
    return episode?.id ?? null;
  }

  private async isSubscribed(userId: string, showId: string) {
    const row = await this.db.query.podcastSubscriptions.findFirst({
      where: and(
        eq(schema.podcastSubscriptions.userId, userId),
        eq(schema.podcastSubscriptions.showId, showId),
      ),
    });
    return row != null;
  }

  private toShowListItem(
    show: typeof schema.podcastShows.$inferSelect,
    subscribed: boolean,
    extras?: {
      episodeCount?: number;
      unplayedCount?: number;
      latestEpisodeAt?: Date;
      favorite?: boolean;
      hasLiveEpisode?: boolean;
    },
  ): PodcastShowListItem {
    return {
      id: show.id,
      slug: show.slug,
      slugStatus: show.slugStatus as PodcastShowListItem["slugStatus"],
      podcastGuid: show.podcastGuid ?? null,
      title: show.title,
      description: plainTextFromHtml(show.description ?? undefined),
      author: show.author ?? undefined,
      showType:
        (show.showType as PodcastShowListItem["showType"]) ?? "episodic",
      language: show.language ?? null,
      explicit: show.explicit,
      categories: show.categoriesJson ?? [],
      coverFileId: show.coverFileId ?? undefined,
      subscribed,
      local: !!show.localOwnerId && !show.isPrivate,
      isPrivate: show.isPrivate,
      isArchived: show.isArchived,
      favorite: extras?.favorite,
      episodeCount: extras?.episodeCount,
      unplayedCount: extras?.unplayedCount,
      latestEpisodeAt: extras?.latestEpisodeAt?.toISOString(),
      hasLiveEpisode: extras?.hasLiveEpisode,
    };
  }

  private toEpisodeListItem(
    episode: typeof schema.podcastEpisodes.$inferSelect,
    extras?: {
      showSlug?: string;
      showTitle?: string;
      showCoverFileId?: string | null;
      inboxStatus?: PodcastEpisodeListItem["inboxStatus"];
      saved?: boolean;
      favorite?: boolean;
      positionSeconds?: number;
      playCount?: number;
    },
  ): PodcastEpisodeListItem {
    return {
      id: episode.id,
      showId: episode.showId,
      showSlug: extras?.showSlug,
      showTitle: extras?.showTitle,
      slug: episode.slug,
      title: episode.title,
      coverFileId: episode.coverFileId ?? extras?.showCoverFileId ?? undefined,
      description: plainTextFromHtml(episode.description ?? undefined),
      publishedAt: episode.publishedAt?.toISOString(),
      durationSeconds: episode.durationSeconds ?? undefined,
      episodeNumber: episode.episodeNumber ?? undefined,
      seasonNumber: episode.seasonNumber ?? undefined,
      episodeType:
        (episode.episodeType as PodcastEpisodeListItem["episodeType"]) ??
        "full",
      mediaStorageKind:
        (episode.mediaStorageKind as PodcastEpisodeListItem["mediaStorageKind"]) ??
        "remote",
      prepareStatus:
        episode.prepareStatus as PodcastEpisodeListItem["prepareStatus"],
      representationId: episode.representationId ?? undefined,
      unavailable: episode.unavailableAt != null,
      hasChapters: Boolean(
        episode.chaptersUrl || (episode.chaptersJson?.length ?? 0) > 0,
      ),
      hasTranscript: Boolean(
        (episode.transcriptsJson?.length ?? 0) > 0 || episode.transcriptText,
      ),
      liveStatus:
        (episode.liveStatus as PodcastEpisodeListItem["liveStatus"]) ?? "none",
      inboxStatus: extras?.inboxStatus,
      saved: extras?.saved,
      favorite: extras?.favorite,
      positionSeconds: extras?.positionSeconds,
      playCount: extras?.playCount,
    };
  }

  async listSubscribedShows(userId: string, query: PodcastListQuery) {
    const subs = await this.db
      .select({ showId: schema.podcastSubscriptions.showId })
      .from(schema.podcastSubscriptions)
      .where(eq(schema.podcastSubscriptions.userId, userId));

    const local = await this.db
      .select({ showId: schema.podcastShows.id })
      .from(schema.podcastShows)
      .where(eq(schema.podcastShows.localOwnerId, userId));
    if (subs.length === 0 && local.length === 0) {
      return { items: [] as PodcastShowListItem[], nextCursor: undefined };
    }

    let showIds = [...new Set([...subs, ...local].map((s) => s.showId))];

    if (query.q) {
      const searchResults = await this.search.query({
        q: query.q,
        types: ["podcast"],
        limit: 200,
        userId,
      });
      const searched = new Set(searchResults.results.map((r) => r.id));
      showIds = showIds.filter((id) => searched.has(id));
    }

    const shows = await this.db
      .select()
      .from(schema.podcastShows)
      .where(inArray(schema.podcastShows.id, showIds))
      .orderBy(asc(schema.podcastShows.title));

    const items = shows.map((show) =>
      this.toShowListItem(
        show,
        subs.some((s) => s.showId === show.id),
      ),
    );

    return { items, nextCursor: undefined };
  }

  async listContinueListening(
    userId: string,
    limit = 20,
  ): Promise<{ items: PodcastContinueListeningItem[] }> {
    const progressRows = await this.db
      .select()
      .from(schema.representationProgress)
      .where(
        and(
          eq(schema.representationProgress.userId, userId),
          eq(schema.representationProgress.workType, "podcast_episode"),
        ),
      )
      .orderBy(desc(schema.representationProgress.updatedAt))
      .limit(limit);

    const items: PodcastContinueListeningItem[] = [];
    for (const row of progressRows) {
      if (row.completedAt) continue;
      const prov = row.nativeProvenanceJson as {
        rawValue?: Record<string, unknown>;
      } | null;
      const rawLoc = (prov?.rawValue ?? row.locatorJson) as Record<
        string,
        unknown
      >;
      if (!isPlaybackProgressLocator(rawLoc)) continue;
      if (rawLoc.completed) continue;

      const episode = await this.db.query.podcastEpisodes.findFirst({
        where: eq(schema.podcastEpisodes.id, row.workId),
      });
      if (!episode || episode.unavailableAt) continue;

      const show = await this.db.query.podcastShows.findFirst({
        where: eq(schema.podcastShows.id, episode.showId),
      });
      if (!show || (show.localOwnerId && show.localOwnerId !== userId))
        continue;

      items.push({
        ...this.toEpisodeListItem(episode, {
          showSlug: show.slug,
          showTitle: show.title,
          showCoverFileId: show.coverFileId,
        }),
        showSlug: show.slug,
        showTitle: show.title,
        positionSeconds: rawLoc.positionSeconds,
      });
    }

    return { items };
  }

  async listDiscoverShows(userId: string, query: PodcastListQuery) {
    // Private feeds are NEVER surfaced in instance discovery
    const conditions = [
      eq(schema.podcastShows.isPrivate, false),
      isNull(schema.podcastShows.localOwnerId),
    ];
    if (query.q) {
      conditions.push(ilike(schema.podcastShows.title, `%${query.q}%`));
    }

    const shows = await this.db
      .select()
      .from(schema.podcastShows)
      .where(and(...conditions))
      .orderBy(asc(schema.podcastShows.title))
      .limit(query.limit ?? 50);

    const items: PodcastShowListItem[] = [];
    for (const show of shows) {
      const subscribed = await this.isSubscribed(userId, show.id);
      items.push(this.toShowListItem(show, subscribed));
    }
    return { items, nextCursor: undefined };
  }

  async getShowDetailById(
    showId: string,
    userId: string,
  ): Promise<PodcastShowDetail> {
    const show = await this.getShow(showId);
    return this.buildShowDetail(show, userId);
  }

  async getShowDetail(
    userId: string,
    showRef: string,
  ): Promise<PodcastShowDetail> {
    const show = await getPodcastShowBySlug(this.db, showRef);
    return this.buildShowDetail(show, userId);
  }

  private async buildShowDetail(
    show: typeof schema.podcastShows.$inferSelect,
    userId: string,
  ): Promise<PodcastShowDetail> {
    this.requireShowAccess(show, userId);
    const [feed, sub, favRow] = await Promise.all([
      this.db.query.podcastFeeds.findFirst({
        where: eq(schema.podcastFeeds.showId, show.id),
      }),
      this.db.query.podcastSubscriptions.findFirst({
        where: and(
          eq(schema.podcastSubscriptions.userId, userId),
          eq(schema.podcastSubscriptions.showId, show.id),
        ),
      }),
      this.db.query.userFavorites.findFirst({
        where: and(
          eq(schema.userFavorites.userId, userId),
          eq(schema.userFavorites.subjectType, "podcast"),
          eq(schema.userFavorites.subjectId, show.id),
        ),
      }),
    ]);

    const orderDir =
      sub?.customSortOrder === "oldest" ||
      (!sub?.customSortOrder && show.showType === "serial")
        ? "oldest"
        : "newest";

    const recentEpisodes = await this.db
      .select()
      .from(schema.podcastEpisodes)
      .where(
        and(
          eq(schema.podcastEpisodes.showId, show.id),
          isNull(schema.podcastEpisodes.unavailableAt),
        ),
      )
      .orderBy(
        orderDir === "oldest"
          ? asc(schema.podcastEpisodes.publishedAt)
          : desc(schema.podcastEpisodes.publishedAt),
      )
      .limit(12);

    const epIds = recentEpisodes.map((e) => e.id);
    const states =
      epIds.length > 0
        ? await this.db
            .select()
            .from(schema.podcastEpisodeUserState)
            .where(
              and(
                eq(schema.podcastEpisodeUserState.userId, userId),
                inArray(schema.podcastEpisodeUserState.episodeId, epIds),
              ),
            )
        : [];
    const stateMap = new Map(states.map((s) => [s.episodeId, s]));

    return {
      ...this.toShowListItem(show, sub != null, { favorite: favRow != null }),
      feedUrl: show.isPrivate ? undefined : feed?.feedUrl,
      websiteUrl: show.websiteUrl ?? null,
      funding: show.fundingJson ?? [],
      persons: show.personsJson ?? [],
      feedHealth: feed
        ? {
            lastFetchedAt: feed.lastFetchedAt?.toISOString() ?? null,
            lastError: feed.lastError ?? null,
            lastHttpStatus: feed.lastHttpStatus ?? null,
            consecutiveFailures: feed.consecutiveFailures,
            nextFetchAt: feed.nextFetchAt?.toISOString() ?? null,
            refreshIntervalMinutes: feed.refreshIntervalMinutes,
            authType: feed.authType as "none" | "basic" | "bearer",
            locked: feed.locked,
          }
        : null,
      subscriptionPreferences: sub
        ? {
            autoDownloadMode: sub.autoDownloadMode as
              "off" | "latest_n" | "all_new",
            keepLatestCount: sub.keepLatestCount,
            deleteAfterPlayed: sub.deleteAfterPlayed,
            notifyReleases: sub.notifyReleases,
            autoQueue: sub.autoQueue,
            playbackSpeedOverride: sub.playbackSpeedOverride ?? null,
            customSortOrder:
              (sub.customSortOrder as "newest" | "oldest" | null) ?? null,
          }
        : null,
      recentEpisodes: recentEpisodes.map((e) => {
        const st = stateMap.get(e.id);
        return this.toEpisodeListItem(e, {
          showSlug: show.slug,
          showTitle: show.title,
          showCoverFileId: show.coverFileId,
          inboxStatus:
            (st?.inboxStatus as PodcastEpisodeListItem["inboxStatus"]) ?? "new",
          saved: Boolean(st?.saved),
          playCount: st?.playCount ?? 0,
        });
      }),
    };
  }

  async listEpisodes(
    showRef: string,
    query: PodcastEpisodeListQuery,
    userId?: string,
  ) {
    const show = await getPodcastShowBySlug(this.db, showRef);
    this.requireShowAccess(show, userId);
    const limit = query.limit ?? 50;
    const offset = query.cursor ? parseInt(query.cursor, 10) : 0;

    let sortDir: "newest" | "oldest" =
      query.sort ?? (show.showType === "serial" ? "oldest" : "newest");
    if (!query.sort && userId) {
      const sub = await this.db.query.podcastSubscriptions.findFirst({
        where: and(
          eq(schema.podcastSubscriptions.userId, userId),
          eq(schema.podcastSubscriptions.showId, show.id),
        ),
      });
      if (
        sub?.customSortOrder === "newest" ||
        sub?.customSortOrder === "oldest"
      ) {
        sortDir = sub.customSortOrder;
      }
    }

    const rows = await this.db
      .select()
      .from(schema.podcastEpisodes)
      .where(
        and(
          eq(schema.podcastEpisodes.showId, show.id),
          isNull(schema.podcastEpisodes.unavailableAt),
        ),
      )
      .orderBy(
        sortDir === "oldest"
          ? asc(schema.podcastEpisodes.publishedAt)
          : desc(schema.podcastEpisodes.publishedAt),
        sortDir === "oldest"
          ? asc(schema.podcastEpisodes.seasonNumber)
          : desc(schema.podcastEpisodes.seasonNumber),
        sortDir === "oldest"
          ? asc(schema.podcastEpisodes.episodeNumber)
          : desc(schema.podcastEpisodes.episodeNumber),
        asc(schema.podcastEpisodes.id),
      );

    const states =
      userId && rows.length > 0
        ? await this.db
            .select()
            .from(schema.podcastEpisodeUserState)
            .where(
              and(
                eq(schema.podcastEpisodeUserState.userId, userId),
                inArray(
                  schema.podcastEpisodeUserState.episodeId,
                  rows.map((r) => r.id),
                ),
              ),
            )
        : [];
    const stateMap = new Map(states.map((s) => [s.episodeId, s]));

    const filtered = rows.filter((ep) => {
      if (!query.filter || query.filter === "all") return true;
      const st = stateMap.get(ep.id);
      const status = st?.inboxStatus ?? "new";
      if (query.filter === "unplayed") return status === "new";
      if (query.filter === "in_progress") return status === "in_progress";
      if (query.filter === "played") return status === "played";
      if (query.filter === "archived") return status === "archived";
      if (query.filter === "saved") return Boolean(st?.saved);
      if (query.filter === "downloaded") return ep.prepareStatus === "ready";
      return true;
    });

    const slice = filtered.slice(offset, offset + limit + 1);
    const hasMore = slice.length > limit;
    const page = hasMore ? slice.slice(0, limit) : slice;

    return {
      items: page.map((e) => {
        const st = stateMap.get(e.id);
        return this.toEpisodeListItem(e, {
          showSlug: show.slug,
          showTitle: show.title,
          showCoverFileId: show.coverFileId,
          inboxStatus:
            (st?.inboxStatus as PodcastEpisodeListItem["inboxStatus"]) ?? "new",
          saved: Boolean(st?.saved),
          playCount: st?.playCount ?? 0,
        });
      }),
      nextCursor: hasMore ? String(offset + limit) : undefined,
    };
  }

  async getEpisodeDetail(
    showRef: string,
    episodeRef: string,
    userId?: string,
  ): Promise<PodcastEpisodeDetail> {
    const show = await getPodcastShowBySlug(this.db, showRef);
    this.requireShowAccess(show, userId);
    const episode = await this.getEpisode(show.id, episodeRef);

    const [st, favRow] = userId
      ? await Promise.all([
          this.db.query.podcastEpisodeUserState.findFirst({
            where: and(
              eq(schema.podcastEpisodeUserState.userId, userId),
              eq(schema.podcastEpisodeUserState.episodeId, episode.id),
            ),
          }),
          this.db.query.userFavorites.findFirst({
            where: and(
              eq(schema.userFavorites.userId, userId),
              eq(schema.userFavorites.subjectType, "podcast_episode"),
              eq(schema.userFavorites.subjectId, episode.id),
            ),
          }),
        ])
      : [undefined, undefined];

    return {
      ...this.toEpisodeListItem(episode, {
        showSlug: show.slug,
        showTitle: show.title,
        showCoverFileId: show.coverFileId,
        inboxStatus:
          (st?.inboxStatus as PodcastEpisodeListItem["inboxStatus"]) ?? "new",
        saved: Boolean(st?.saved),
        favorite: favRow != null,
        playCount: st?.playCount ?? 0,
      }),
      showId: show.id,
      showSlug: show.slug,
      showTitle: show.title,
      guid: episode.guid,
      prepareError: episode.prepareError ?? undefined,
      enclosureUrl: show.isPrivate ? null : episode.enclosureUrl,
      enclosureMime: episode.enclosureMime ?? null,
      enclosureBytes: episode.enclosureBytes ?? null,
      chaptersUrl: episode.chaptersUrl ?? null,
      chapters: episode.chaptersJson ?? [],
      transcripts: episode.transcriptsJson ?? [],
      transcriptCues: episode.transcriptCuesJson ?? [],
      transcriptText: episode.transcriptText ?? null,
      persons: episode.personsJson ?? [],
      alternateEnclosures: show.isPrivate
        ? []
        : (episode.alternateEnclosuresJson ?? []),
      funding:
        (episode.fundingJson?.length ?? 0) > 0
          ? episode.fundingJson
          : (show.fundingJson ?? []),
      soundbites: episode.soundbitesJson ?? [],
      liveStartAt: episode.liveStartAt?.toISOString() ?? null,
      liveEndAt: episode.liveEndAt?.toISOString() ?? null,
    };
  }

  async subscribe(userId: string, feedUrl: string) {
    const response = await fetchPodcastFeed(feedUrl);
    const parsed = await parsePodcastFeed(response.body);

    const { showId, feedId, created } = await findOrCreateShowForFeedUrl(
      this.db,
      response.feedUrl,
      parsed.title,
      this.search,
    );

    await this.db
      .insert(schema.podcastSubscriptions)
      .values({ userId, showId })
      .onConflictDoNothing();

    if (created) await this.syncSource(feedId, false, response);

    const show = await this.getShow(showId);
    return this.toShowListItem(show, true);
  }

  /** Follow a catalog show without introducing or fetching a new publication source. */
  async followExistingShow(userId: string, showRef: string) {
    const show = await this.getShowByRef(showRef, userId);
    await this.db
      .insert(schema.podcastSubscriptions)
      .values({ userId, showId: show.id })
      .onConflictDoNothing();
    return this.toShowListItem(show, true);
  }

  async unsubscribe(userId: string, showRef: string) {
    const show = await getPodcastShowBySlug(this.db, showRef);
    await this.db
      .delete(schema.podcastSubscriptions)
      .where(
        and(
          eq(schema.podcastSubscriptions.userId, userId),
          eq(schema.podcastSubscriptions.showId, show.id),
        ),
      );
  }

  private notifications?: NotificationService;
  setNotifications(service: NotificationService) {
    this.notifications = service;
  }

  syncSource(
    feedId: string,
    scheduled = false,
    initial?: Awaited<ReturnType<typeof discoverFeed>>,
  ) {
    return runPodcastFeedSync(
      this.db,
      feedId,
      this.search,
      this.coverPipeline,
      this.encryptionSecret,
      this.notifications,
      initial,
      scheduled,
    );
  }

  async enqueueFeedSync(feedId: string, scheduled = false) {
    if (!this.jobs || process.env.NODE_ENV === "test") {
      await this.syncSource(feedId, scheduled);
      return;
    }
    await this.jobs.enqueue(
      JOB_TYPES.PODCAST_FEED_SYNC,
      { feedId, scheduled },
      { singletonKey: `podcast-feed-${feedId}` },
    );
  }

  async runEnclosureFetch(
    episodeId: string,
    enclosureUrlOverride?: string,
  ): Promise<void> {
    const existing = prepareWaiters.get(episodeId);
    if (existing && !enclosureUrlOverride) {
      await existing;
      return;
    }

    const work = runPodcastEnclosureFetch(
      this.db,
      this.files,
      this.representations,
      this.jobs,
      episodeId,
      {
        enclosureUrlOverride,
        encryptionSecret: this.encryptionSecret,
      },
    ).finally(() => {
      prepareWaiters.delete(episodeId);
    });

    prepareWaiters.set(episodeId, work);
    await work;
  }

  private async isPreparedRepresentationPlayable(
    representationId: string,
  ): Promise<boolean> {
    const links =
      await this.representations.listFilesForRepresentation(representationId);
    if (links.length === 0) return false;

    const file = await this.files.getFile(links[0]!.fileId);
    if (file.size < MIN_ENCLOSURE_BYTES) return false;

    const { stream } = await this.files.getStream(file.id);
    const chunks: Buffer[] = [];
    let total = 0;
    const maxProbe = Math.min(file.size, 256 * 1024);
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
      total += chunk.length;
      if (total >= maxProbe) break;
    }

    try {
      await validateEnclosureAudio(
        Buffer.concat(chunks),
        file.mediaType ?? "audio/mpeg",
      );
      return true;
    } catch {
      return false;
    }
  }

  private async discardInvalidPrepare(episodeId: string) {
    const episode = await this.db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.id, episodeId),
    });
    if (!episode?.representationId) return;

    const links = await this.representations.listFilesForRepresentation(
      episode.representationId,
    );
    for (const link of links) {
      await this.representations.unlinkFile(
        episode.representationId,
        link.fileId,
      );
      try {
        await this.files.deleteFile(link.fileId);
      } catch {
        // File may already be gone from storage.
      }
    }

    await this.db
      .update(schema.podcastEpisodes)
      .set({
        representationId: null,
        prepareStatus: "none",
        prepareError: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.podcastEpisodes.id, episodeId));
  }

  private prepareResult(
    episode: typeof schema.podcastEpisodes.$inferSelect,
  ): PodcastPrepareResult {
    if (episode.prepareStatus === "ready" && episode.representationId) {
      return {
        prepareStatus: "ready",
        representationId: episode.representationId,
      };
    }
    if (episode.prepareStatus === "failed") {
      return {
        prepareStatus: "failed",
        prepareError: episode.prepareError ?? "Prepare failed",
      };
    }
    return { prepareStatus: "pending" };
  }

  async ensureEpisodePrepared(
    episodeId: string,
    userId?: string,
  ): Promise<PodcastPrepareResult> {
    let episode = await this.db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.id, episodeId),
    });
    if (!episode) throw new NotFoundError("Episode not found");
    const show = await this.getShow(episode.showId);
    if (show.localOwnerId || show.isPrivate) {
      this.requireShowAccess(show, userId);
    }
    if (show.localOwnerId && !episode.enclosureUrl) {
      const links = episode.representationId
        ? await this.representations.listFilesForRepresentation(
            episode.representationId,
          )
        : [];
      const content = links.filter((l) => l.role === "content");
      if (content.length) {
        await this.files.loadStorageLocations();
        for (const link of content) {
          const file = await this.files.getFile(link.fileId);
          if (
            !(await this.files
              .getStorageService()
              .getAdapter(file.storageLocationId)
              .exists(file.relativePath))
          )
            return {
              prepareStatus: "failed",
              prepareError:
                "Local media unavailable; recover the ingestion item",
            };
        }
        return {
          prepareStatus: "ready",
          representationId: episode.representationId!,
        };
      }
      return {
        prepareStatus: "failed",
        prepareError: "Local media unavailable; recover the ingestion item",
      };
    }

    if (episode.prepareStatus === "ready" && episode.representationId) {
      const links = await this.representations.listFilesForRepresentation(
        episode.representationId,
      );
      if (links.length > 0) {
        const playable = await this.isPreparedRepresentationPlayable(
          episode.representationId,
        );
        if (playable) {
          return {
            prepareStatus: "ready",
            representationId: episode.representationId,
          };
        }
        await this.discardInvalidPrepare(episodeId);
        episode = await this.db.query.podcastEpisodes.findFirst({
          where: eq(schema.podcastEpisodes.id, episodeId),
        });
        if (!episode) throw new NotFoundError("Episode not found");
      }
    }

    try {
      await this.runEnclosureFetch(episodeId);
    } catch {
      // runPodcastEnclosureFetch records failure on the episode row.
    }

    episode = await this.db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.id, episodeId),
    });
    if (!episode) throw new NotFoundError("Episode not found");
    return this.prepareResult(episode);
  }

  async indexShow(showId: string) {
    const show = await this.getShow(showId);
    await this.search.upsert({
      entityType: "podcast",
      entityId: show.id,
      title: show.title,
      body: [show.description, show.author].filter(Boolean).join(" "),
    });
  }
  async applyIngestedMetadata(
    episodeId: string,
    values: Record<string, unknown>,
    protectedFields: Set<string>,
  ) {
    const episode = await this.db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.id, episodeId),
    });
    if (!episode) throw new NotFoundError("Podcast episode not found");
    const updates: Partial<typeof schema.podcastEpisodes.$inferInsert> = {
      updatedAt: new Date(),
    };
    for (const field of ["title", "description"] as const)
      if (
        !protectedFields.has(field) &&
        typeof values[field] === "string" &&
        values[field]
      )
        updates[field] = values[field];
    if (
      !protectedFields.has("runtime") &&
      !protectedFields.has("durationSeconds") &&
      typeof values.runtime === "number"
    )
      updates.durationSeconds = Math.ceil(values.runtime);
    await this.db
      .update(schema.podcastEpisodes)
      .set(updates)
      .where(eq(schema.podcastEpisodes.id, episodeId));
    await this.indexShow(episode.showId);
  }

  async listAllShowIds(): Promise<string[]> {
    const rows = await this.db
      .select({ id: schema.podcastShows.id })
      .from(schema.podcastShows);
    return rows.map((r) => r.id);
  }

  async syncDueSubscribedFeeds(limit = 20, comics = false): Promise<number> {
    const due = await listDueSources(this.db, limit, new Date(), comics);
    for (const { id: feedId } of due) {
      await this.enqueueFeedSync(feedId, true);
    }
    return due.length;
  }

  async syncFeedsWithSubscribers() {
    return this.syncDueSubscribedFeeds(50);
  }
}
