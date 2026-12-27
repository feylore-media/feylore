import { eq, and, lte, or, sql, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { decryptConfig, encryptConfig } from "../../security/secrets.js";
import { outboundFetch } from "../metadata/outbound-fetch.js";
import { savePodcastEpisodes } from "../podcasts/episodes.js";
import type { PostgresSearchIndex } from "../search/index.js";
import type { CoverPipeline } from "../metadata/cover.js";
import type { PodcastFeedAuthType } from "../../../shared/podcast-domain.js";
import type { NotificationService } from "../notifications/service.js";
import { comicProvider, mangaFeedId } from "../comics/providers.js";
import { MetadataProviderInfrastructure } from "../metadata/provider-infrastructure.js";
import { MAX_FEED_BYTES } from "./feed.js";
import {
  saveComicReleases,
  notifySubscribers,
  activeFollowers,
} from "./releases.js";

/** Large catalogs (e.g. long-running shows with HTML show notes) can exceed 2MB. */
export { MAX_FEED_BYTES } from "./feed.js";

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
  const interval = Math.max(
    30,
    Math.min(10080, options.refreshIntervalMinutes),
  );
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

export async function syncPublicationFeed(
  db: Database,
  feedId: string,
  search: PostgresSearchIndex,
  coverPipeline?: CoverPipeline,
  encryptionSecret?: string,
  notifications?: NotificationService,
  initial?: Awaited<ReturnType<typeof outboundFetch>>,
  scheduled = false,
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
        or(
          eq(schema.podcastFeeds.syncInProgress, false),
          lte(schema.podcastFeeds.updatedAt, new Date(Date.now() - 3600000)),
        ),
        scheduled ? dueCondition(new Date(), true) : undefined,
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
    if (feed.authType !== "none" && !headers.Authorization)
      throw new Error("Feed credentials unavailable");
    if (feed.etag) headers["If-None-Match"] = feed.etag;
    if (feed.lastModified) headers["If-Modified-Since"] = feed.lastModified;

    const manga = mangaFeedId(feed.feedUrl);
    if (manga) {
      const config = await db.query.metadataProviders.findFirst({
        where: eq(schema.metadataProviders.key, "mangadex"),
      });
      const policy = await db.query.systemSettings.findFirst({
        where: eq(schema.systemSettings.key, "metadata.retrieval.mangadex"),
      });
      if (
        config?.enabled === false ||
        (policy && String(policy.value) !== "local-cache-remote")
      )
        throw new Error("Provider disabled");
    }
    const request = () =>
      outboundFetch(feed.feedUrl, {
        timeoutMs: 15000,
        maxBytes: MAX_FEED_BYTES,
        maxRedirects: manga ? 0 : 5,
        headers,
      });
    const response =
      initial ??
      (manga
        ? await new MetadataProviderInfrastructure(
            db,
            encryptionSecret ?? "",
          ).executeRequests(
            comicProvider("mangadex"),
            { priority: "bulk" },
            request,
          )
        : await request());
    lastHttpStatus = response.status;
    retryAfterHeader = response.headers.get("retry-after");

    if (response.status === 304) {
      if (!feed.etag && !feed.lastModified)
        throw new Error("Unexpected unconditional 304");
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

    const result = feed.showId
      ? await savePodcastEpisodes(
          db,
          feed.showId,
          response.body,
          search,
          coverPipeline,
        )
      : await saveComicReleases(
          db,
          feed,
          response.body,
          response.finalUrl ?? feed.feedUrl,
        );
    const { newEpisodeIds, locked } = result;
    if (notifications && feed.lastFetchedAt && result.releaseIds.length)
      await notifySubscribers(db, notifications, feed, result.releaseIds);
    const now = new Date();
    await db
      .update(schema.podcastFeeds)
      .set({
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
        lastFetchedAt: now,
        lastError: null,
        lastHttpStatus: response.status,
        consecutiveFailures: 0,
        locked,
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
    const safeMsg = feed.showId
      ? redactFeedError(rawMsg)
      : "Publication feed refresh failed";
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

function dueCondition(now: Date, comics: boolean) {
  const f = schema.publicationSources;
  return and(
    or(isNull(f.nextFetchAt), lte(f.nextFetchAt, now)),
    or(
      sql`exists (select 1 from podcast_subscriptions ps where ps.show_id = ${f.showId})`,
      comics ? activeFollowers : undefined,
    ),
  );
}

export async function listDueSources(
  db: Database,
  limit = 20,
  now = new Date(),
  comics = true,
) {
  const f = schema.publicationSources;
  return db
    .select({ id: f.id, showId: f.showId })
    .from(f)
    .where(
      and(
        or(
          eq(f.syncInProgress, false),
          lte(f.updatedAt, new Date(now.getTime() - 3600000)),
        ),
        dueCondition(now, comics),
      ),
    )
    .orderBy(sql`${f.nextFetchAt} asc nulls first`, f.id)
    .limit(Math.min(50, limit));
}
