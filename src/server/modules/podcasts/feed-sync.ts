import { eq, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  allocatePodcastShowCanonicalSlug,
  generateUniquePodcastShowId,
  pendingPodcastShowIdentity,
} from "./identity.js";
import type { PostgresSearchIndex } from "../search/index.js";
import type { PodcastFeedAuthType } from "../../../shared/podcast-domain.js";

import { ConflictError } from "../../../shared/errors.js";
import { registerSource } from "../subscriptions/registration.js";
import { listDueSources } from "../subscriptions/sync.js";
export {
  syncPublicationFeed as runPodcastFeedSync,
  MAX_FEED_BYTES,
  computeNextFetchAt,
  parseRetryAfterMs,
  redactFeedError,
  buildFeedAuthHeaders,
  encryptFeedAuthSecret,
} from "../subscriptions/sync.js";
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

  if (isPrivate && !ownerUserId) throw new Error("Private feed owner required");
  const result = await registerSource(
    db,
    feedUrl,
    ownerUserId,
    async (db, existingFeed, canonicalUrl) => {
      if (existingFeed) {
        if (!existingFeed.showId)
          throw new ConflictError(
            "Feed already registered for a different publication",
          );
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
      const canonicalSlug = await allocatePodcastShowCanonicalSlug(
        db,
        parsedTitle,
      );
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
        feedUrl: canonicalUrl,
        authType: options?.authType ?? "none",
        encryptedAuthSecret: options?.encryptedAuthSecret ?? null,
        refreshIntervalMinutes: options?.refreshIntervalMinutes ?? 360,
      });

      return { showId: id, feedId, created: true };
    },
  );
  if (result.created && !isPrivate) {
    await search.upsert({
      entityType: "podcast",
      entityId: result.showId,
      title: parsedTitle,
    });
  }

  return result;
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
  const rows = await listDueSources(db, limit, now, false);
  return rows.flatMap((row) =>
    row.showId ? [{ id: row.id, showId: row.showId }] : [],
  );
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
