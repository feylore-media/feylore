import { eq, and, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { decryptConfig, encryptConfig } from "../../security/secrets.js";
import { outboundFetch } from "../metadata/outbound-fetch.js";
import { parsePodcastFeed } from "./feed-parser.js";
import {
  allocateEpisodeSlug,
  allocatePodcastShowCanonicalSlug,
  generateUniquePodcastShowId,
  pendingPodcastShowIdentity,
  promotePodcastShowSlugIfPending,
} from "./identity.js";
import type { PostgresSearchIndex } from "../search/index.js";
import type { CoverPipeline } from "../metadata/cover.js";
import type { PodcastFeedAuthType } from "../../../shared/podcast-domain.js";

/** Large catalogs (e.g. long-running shows with HTML show notes) can exceed 2MB. */
export const MAX_FEED_BYTES = 8 * 1024 * 1024;

const BACKOFF_MINUTES = [15, 60, 240, 720, 1440] as const;

export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue?.trim()) return null;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    return Math.min(secs, 86400) * 1000;
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(delta, 86400 * 1000);
  }
  return null;
}

export function computeNextFetchAt(options: {
  refreshIntervalMinutes: number;
  consecutiveFailures: number;
  retryAfterHeader?: string | null;
  now?: Date;
}): Date {
  const baseMs = (options.now ?? new Date()).getTime();
  const retryMs = parseRetryAfterMs(options.retryAfterHeader ?? null);
  if (retryMs !== null) {
    return new Date(baseMs + retryMs);
  }
  if (options.consecutiveFailures > 0) {
    const idx = Math.min(
      options.consecutiveFailures - 1,
      BACKOFF_MINUTES.length - 1,
    );
    return new Date(baseMs + BACKOFF_MINUTES[idx]! * 60_000);
  }
  const interval = Math.max(30, Math.min(10080, options.refreshIntervalMinutes));
  return new Date(baseMs + interval * 60_000);
}

/** Redact query strings, credentials, and basic/bearer secrets from error text. */
export function redactFeedError(message: string): string {
  return message
    .replace(/https?:\/\/[^\s"']+/gi, (match) => {
      try {
        const u = new URL(match);
        u.username = "";
        u.password = "";
        u.search = u.search ? "?[redacted]" : "";
        return u.toString();
      } catch {
        return "[redacted-url]";
      }
    })
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/=._-]+/gi, "$1 [redacted]")
    .slice(0, 500);
}

export function encryptFeedAuthSecret(
  authType: PodcastFeedAuthType,
  secretPayload: { username?: string; secret?: string },
  encryptionSecret: string,
): string | null {
  if (authType === "none" || !secretPayload.secret) return null;
  const payload =
    authType === "basic"
      ? { username: secretPayload.username ?? "", secret: secretPayload.secret }
      : { secret: secretPayload.secret };
  return encryptConfig(encryptionSecret, payload);
}

export function buildFeedAuthHeaders(
  authType: string,
  encryptedSecret: string | null,
  encryptionSecret?: string,
): Record<string, string> {
  if (authType === "none" || !encryptedSecret || !encryptionSecret) return {};
  try {
    const decrypted = decryptConfig(encryptionSecret, encryptedSecret) as {
      username?: string;
      secret?: string;
    };
    if (authType === "basic" && decrypted.secret !== undefined) {
      const encoded = Buffer.from(
        `${decrypted.username ?? ""}:${decrypted.secret}`,
        "utf8",
      ).toString("base64");
      return { Authorization: `Basic ${encoded}` };
    }
    if (authType === "bearer" && decrypted.secret) {
      return { Authorization: `Bearer ${decrypted.secret}` };
    }
  } catch {
    // Do not leak decryption failure details
  }
  return {};
}

export async function runPodcastFeedSync(
  db: Database,
  feedId: string,
  search: PostgresSearchIndex,
  coverPipeline?: CoverPipeline,
  encryptionSecret?: string,
): Promise<{ newEpisodeIds: string[]; status: number }> {
  const feed = await db.query.podcastFeeds.findFirst({
    where: eq(schema.podcastFeeds.id, feedId),
  });
  if (!feed) throw new Error("Feed not found");

  const [claimed] = await db
    .update(schema.podcastFeeds)
    .set({ syncInProgress: true, updatedAt: new Date() })
    .where(
      and(
        eq(schema.podcastFeeds.id, feedId),
        eq(schema.podcastFeeds.syncInProgress, false),
      ),
    )
    .returning({ id: schema.podcastFeeds.id });
  if (!claimed) return { newEpisodeIds: [], status: 0 };

  let lastHttpStatus: number | null = null;
  let retryAfterHeader: string | null = null;

  try {
    const headers: Record<string, string> = {
      ...buildFeedAuthHeaders(
        feed.authType,
        feed.encryptedAuthSecret,
        encryptionSecret,
      ),
    };
    if (feed.etag) headers["If-None-Match"] = feed.etag;
    if (feed.lastModified) headers["If-Modified-Since"] = feed.lastModified;

    const response = await outboundFetch(feed.feedUrl, {
      maxBytes: MAX_FEED_BYTES,
      maxRedirects: 5,
      headers,
    });
    lastHttpStatus = response.status;
    retryAfterHeader = response.headers.get("retry-after");

    if (response.status === 304) {
      const now = new Date();
      await db
        .update(schema.podcastFeeds)
        .set({
          lastFetchedAt: now,
          lastError: null,
          lastHttpStatus: 304,
          consecutiveFailures: 0,
          nextFetchAt: computeNextFetchAt({
            refreshIntervalMinutes: feed.refreshIntervalMinutes,
            consecutiveFailures: 0,
            retryAfterHeader,
            now,
          }),
          updatedAt: now,
        })
        .where(eq(schema.podcastFeeds.id, feedId));
      return { newEpisodeIds: [], status: 304 };
    }

    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Feed fetch failed: HTTP ${response.status}`);
    }

    const parsed = await parsePodcastFeed(response.body);
    const show = await db.query.podcastShows.findFirst({
      where: eq(schema.podcastShows.id, feed.showId),
    });
    if (!show) throw new Error("Show not found");

    await db
      .update(schema.podcastShows)
      .set({
        title: parsed.title,
        description: parsed.description ?? show.description,
        author: parsed.author ?? show.author,
        podcastGuid: parsed.podcastGuid ?? show.podcastGuid,
        showType: parsed.showType,
        language: parsed.language ?? show.language,
        explicit: parsed.explicit,
        categoriesJson:
          parsed.categories.length > 0
            ? parsed.categories
            : show.categoriesJson,
        fundingJson:
          parsed.funding.length > 0 ? parsed.funding : show.fundingJson,
        personsJson:
          parsed.persons.length > 0 ? parsed.persons : show.personsJson,
        websiteUrl: parsed.link ?? show.websiteUrl,
        updatedAt: new Date(),
      })
      .where(eq(schema.podcastShows.id, feed.showId));

    await promotePodcastShowSlugIfPending(db, feed.showId, parsed.title);

    const feedGuids = new Set(parsed.episodes.map((e) => e.guid));
    const newEpisodeIds: string[] = [];

    for (const item of parsed.episodes) {
      const existing = await db.query.podcastEpisodes.findFirst({
        where: and(
          eq(schema.podcastEpisodes.showId, feed.showId),
          eq(schema.podcastEpisodes.guid, item.guid),
        ),
      });

      if (existing) {
        await db
          .update(schema.podcastEpisodes)
          .set({
            title: item.title,
            description: item.description,
            episodeType: item.episodeType,
            publishedAt: item.publishedAt,
            durationSeconds: item.durationSeconds ?? existing.durationSeconds,
            episodeNumber: item.episodeNumber ?? existing.episodeNumber,
            seasonNumber: item.seasonNumber ?? existing.seasonNumber,
            enclosureUrl: item.enclosureUrl ?? existing.enclosureUrl,
            enclosureMime: item.enclosureMime ?? existing.enclosureMime,
            enclosureBytes: item.enclosureBytes ?? existing.enclosureBytes,
            chaptersUrl: item.chaptersUrl ?? existing.chaptersUrl,
            transcriptsJson:
              item.transcripts.length > 0
                ? item.transcripts
                : existing.transcriptsJson,
            personsJson:
              item.persons.length > 0 ? item.persons : existing.personsJson,
            alternateEnclosuresJson:
              item.alternateEnclosures.length > 0
                ? item.alternateEnclosures
                : existing.alternateEnclosuresJson,
            fundingJson:
              item.funding.length > 0 ? item.funding : existing.fundingJson,
            soundbitesJson:
              item.soundbites.length > 0
                ? item.soundbites
                : existing.soundbitesJson,
            liveStatus: item.liveStatus,
            liveStartAt: item.liveStartAt ?? existing.liveStartAt,
            liveEndAt: item.liveEndAt ?? existing.liveEndAt,
            unavailableAt: null,
            updatedAt: new Date(),
          })
          .where(eq(schema.podcastEpisodes.id, existing.id));

        if (!show.isPrivate) {
          await search.upsert({
            entityType: "podcast_episode",
            entityId: existing.id,
            title: item.title,
            body: parsed.title,
          });
        }
        continue;
      }

      const episodeId = generateId();
      const slug = await allocateEpisodeSlug(db, feed.showId, item.title);
      await db.insert(schema.podcastEpisodes).values({
        id: episodeId,
        showId: feed.showId,
        slug,
        title: item.title,
        description: item.description,
        guid: item.guid,
        episodeType: item.episodeType,
        mediaStorageKind: "remote",
        publishedAt: item.publishedAt,
        durationSeconds: item.durationSeconds,
        episodeNumber: item.episodeNumber,
        seasonNumber: item.seasonNumber,
        enclosureUrl: item.enclosureUrl,
        enclosureMime: item.enclosureMime,
        enclosureBytes: item.enclosureBytes,
        chaptersUrl: item.chaptersUrl,
        transcriptsJson: item.transcripts,
        personsJson: item.persons,
        alternateEnclosuresJson: item.alternateEnclosures,
        fundingJson: item.funding,
        soundbitesJson: item.soundbites,
        liveStatus: item.liveStatus,
        liveStartAt: item.liveStartAt,
        liveEndAt: item.liveEndAt,
        prepareStatus: "none",
      });
      newEpisodeIds.push(episodeId);

      if (!show.isPrivate) {
        await search.upsert({
          entityType: "podcast_episode",
          entityId: episodeId,
          title: item.title,
          body: parsed.title,
        });
      }
    }

    // Mark dropped remote episodes unavailable, NEVER touching locally imported or cached episodes
    const existingEpisodes = await db
      .select({
        id: schema.podcastEpisodes.id,
        guid: schema.podcastEpisodes.guid,
        mediaStorageKind: schema.podcastEpisodes.mediaStorageKind,
        representationId: schema.podcastEpisodes.representationId,
      })
      .from(schema.podcastEpisodes)
      .where(eq(schema.podcastEpisodes.showId, feed.showId));

    const toMarkUnavailable = existingEpisodes
      .filter(
        (e) =>
          !feedGuids.has(e.guid) &&
          e.mediaStorageKind === "remote" &&
          !e.representationId,
      )
      .map((e) => e.id);

    if (toMarkUnavailable.length > 0) {
      await db
        .update(schema.podcastEpisodes)
        .set({ unavailableAt: new Date(), updatedAt: new Date() })
        .where(inArray(schema.podcastEpisodes.id, toMarkUnavailable));
    }

    if (!show.isPrivate) {
      await search.upsert({
        entityType: "podcast",
        entityId: feed.showId,
        title: parsed.title,
        body: [parsed.description, parsed.author, ...parsed.categories]
          .filter(Boolean)
          .join(" "),
      });
    }

    if (parsed.imageUrl && coverPipeline && !show.coverFileId) {
      await coverPipeline.fetchAndStorePodcastCover({
        showId: feed.showId,
        coverUrl: parsed.imageUrl,
      });
    }

    const now = new Date();
    await db
      .update(schema.podcastFeeds)
      .set({
        etag: response.headers.get("etag") ?? feed.etag,
        lastModified:
          response.headers.get("last-modified") ?? feed.lastModified,
        lastFetchedAt: now,
        lastError: null,
        lastHttpStatus: response.status,
        consecutiveFailures: 0,
        locked: parsed.locked,
        nextFetchAt: computeNextFetchAt({
          refreshIntervalMinutes: feed.refreshIntervalMinutes,
          consecutiveFailures: 0,
          retryAfterHeader,
          now,
        }),
        updatedAt: now,
      })
      .where(eq(schema.podcastFeeds.id, feedId));

    return { newEpisodeIds, status: response.status };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : "Feed sync failed";
    const safeMsg = redactFeedError(rawMsg);
    const failures = feed.consecutiveFailures + 1;
    const now = new Date();
    await db
      .update(schema.podcastFeeds)
      .set({
        lastError: safeMsg,
        lastHttpStatus,
        consecutiveFailures: failures,
        nextFetchAt: computeNextFetchAt({
          refreshIntervalMinutes: feed.refreshIntervalMinutes,
          consecutiveFailures: failures,
          retryAfterHeader,
          now,
        }),
        updatedAt: now,
      })
      .where(eq(schema.podcastFeeds.id, feedId));
    throw err;
  } finally {
    await db
      .update(schema.podcastFeeds)
      .set({ syncInProgress: false, updatedAt: new Date() })
      .where(eq(schema.podcastFeeds.id, feedId));
  }
}

export async function findOrCreateShowForFeedUrl(
  db: Database,
  feedUrl: string,
  parsedTitle: string,
  search: PostgresSearchIndex,
  options?: {
    isPrivate?: boolean;
    ownerUserId?: string;
    authType?: PodcastFeedAuthType;
    encryptedAuthSecret?: string | null;
    refreshIntervalMinutes?: number;
  },
): Promise<{ showId: string; feedId: string; created: boolean }> {
  const isPrivate =
    Boolean(options?.isPrivate) ||
    (options?.authType !== undefined && options.authType !== "none");
  const ownerUserId = isPrivate ? (options?.ownerUserId ?? null) : null;

  const existingFeed = await db.query.podcastFeeds.findFirst({
    where: ownerUserId
      ? and(
          eq(schema.podcastFeeds.feedUrl, feedUrl),
          eq(schema.podcastFeeds.ownerUserId, ownerUserId),
        )
      : and(
          eq(schema.podcastFeeds.feedUrl, feedUrl),
          isNull(schema.podcastFeeds.ownerUserId),
        ),
  });

  if (existingFeed) {
    if (options?.encryptedAuthSecret) {
      await db
        .update(schema.podcastFeeds)
        .set({
          authType: options.authType ?? existingFeed.authType,
          encryptedAuthSecret: options.encryptedAuthSecret,
          updatedAt: new Date(),
        })
        .where(eq(schema.podcastFeeds.id, existingFeed.id));
    }
    return {
      showId: existingFeed.showId,
      feedId: existingFeed.id,
      created: false,
    };
  }

  const id = await generateUniquePodcastShowId(db);
  const canonicalSlug = await allocatePodcastShowCanonicalSlug(db, parsedTitle);
  const identity = canonicalSlug
    ? { id, slug: canonicalSlug, slugStatus: "canonical" as const }
    : pendingPodcastShowIdentity(id);

  await db.insert(schema.podcastShows).values({
    id: identity.id,
    slug: identity.slug,
    slugStatus: identity.slugStatus,
    localOwnerId: ownerUserId,
    isPrivate,
    title: parsedTitle,
  });

  const feedId = generateId();
  await db.insert(schema.podcastFeeds).values({
    id: feedId,
    showId: id,
    ownerUserId,
    feedUrl,
    authType: options?.authType ?? "none",
    encryptedAuthSecret: options?.encryptedAuthSecret ?? null,
    refreshIntervalMinutes: options?.refreshIntervalMinutes ?? 360,
  });

  if (!isPrivate) {
    await search.upsert({
      entityType: "podcast",
      entityId: id,
      title: parsedTitle,
    });
  }

  return { showId: id, feedId, created: true };
}

/**
 * Return up to `limit` subscribed feeds whose `next_fetch_at` is due (or null).
 * Deduplicates shared public feeds (1 row per public feed regardless of subscriber count).
 */
export async function listDueSubscribedFeeds(
  db: Database,
  limit = 20,
  now = new Date(),
): Promise<Array<{ id: string; showId: string }>> {
  const rows = await db
    .selectDistinct({
      id: schema.podcastFeeds.id,
      showId: schema.podcastFeeds.showId,
    })
    .from(schema.podcastFeeds)
    .innerJoin(
      schema.podcastSubscriptions,
      eq(schema.podcastFeeds.showId, schema.podcastSubscriptions.showId),
    )
    .where(
      and(
        eq(schema.podcastFeeds.syncInProgress, false),
        or(
          isNull(schema.podcastFeeds.nextFetchAt),
          lte(schema.podcastFeeds.nextFetchAt, now),
        ),
      ),
    )
    .limit(limit);
  return rows;
}

export async function countActiveSubscribers(
  db: Database,
  showId: string,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.podcastSubscriptions)
    .where(eq(schema.podcastSubscriptions.showId, showId));
  return row?.count ?? 0;
}
