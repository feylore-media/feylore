import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import {
  publicationSources as feeds,
  publicationFollows as follows,
  publicationReleases as releases,
  podcastSubscriptions,
  podcastShows,
  comicSeries,
  comics,
  libraryMemberships,
} from "../../db/schema.js";
import { AuthorizationService } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import type { NotificationService } from "../notifications/service.js";
import { chapters, mangaFeedId } from "../comics/providers.js";
import { parseReleases } from "./feed.js";

type Source = typeof feeds.$inferSelect;

export const activeFollowers = sql`exists (
 select 1 from publication_follows pf join comics c on c.series_id = ${feeds.comicSeriesId}
 join library_memberships lm on lm.target_type='comic' and lm.target_id=c.id and lm.user_id=pf.user_id
 where pf.feed_id=${feeds.id} and (${feeds.ownerUserId} is null or ${feeds.ownerUserId}=pf.user_id)
)`;

export async function saveComicReleases(
  db: Database,
  feed: Source,
  xml: string,
  base: string,
) {
  const parsed = mangaFeedId(feed.feedUrl)
    ? {
        title: feed.feedTitle,
        releases: chapters(xml).map((chapter) => ({
          ...chapter,
          chapterDetails: chapter,
          publishedAt: chapter.publishedAt
            ? new Date(chapter.publishedAt)
            : null,
        })),
      }
    : await parseReleases(xml, base);
  const releaseIds = await db.transaction(async (tx) => {
    await tx
      .update(feeds)
      .set({ feedTitle: parsed.title })
      .where(eq(feeds.id, feed.id));
    if (!parsed.releases.length) return [];
    // Publisher corrections retain the release ID. Only rows which kept a
    // newly allocated ID represent discoveries eligible for notification.
    const rows = parsed.releases.map((item) => ({
      ...item,
      id: randomUUID(),
      feedId: feed.id,
    }));
    const candidates = new Set<string>(rows.map((row) => row.id));
    const changed = await tx
      .insert(releases)
      .values(rows)
      .onConflictDoUpdate({
        target: [releases.feedId, releases.releaseKey],
        set: {
          title: sql`excluded.title`,
          chapterDetails: sql`excluded.chapter_details`,
          destination: sql`excluded.destination`,
          publishedAt: sql`coalesce(excluded.published_at, ${releases.publishedAt})`,
        },
        setWhere: sql`${releases.title} is distinct from excluded.title
        or ${releases.chapterDetails} is distinct from excluded.chapter_details or ${releases.destination} is distinct from excluded.destination
        or (excluded.published_at is not null and ${releases.publishedAt} is distinct from excluded.published_at)`,
      })
      .returning({ id: releases.id });
    return changed.map((row) => row.id).filter((id) => candidates.has(id));
  });
  return { releaseIds, newEpisodeIds: [], locked: false };
}

export async function notifySubscribers(
  db: Database,
  service: NotificationService,
  feed: Source,
  ids: string[],
) {
  const recipients = feed.showId
    ? await db
        .select({ id: podcastSubscriptions.userId, slug: podcastShows.slug })
        .from(podcastSubscriptions)
        .innerJoin(
          podcastShows,
          eq(podcastShows.id, podcastSubscriptions.showId),
        )
        .where(
          and(
            eq(podcastSubscriptions.showId, feed.showId),
            eq(podcastSubscriptions.notifyReleases, true),
          ),
        )
    : await db
        .selectDistinct({ id: follows.userId, slug: comicSeries.slug })
        .from(follows)
        .innerJoin(comicSeries, eq(comicSeries.id, feed.comicSeriesId!))
        .innerJoin(comics, eq(comics.seriesId, comicSeries.id))
        .innerJoin(
          libraryMemberships,
          and(
            eq(libraryMemberships.targetType, "comic"),
            eq(libraryMemberships.targetId, comics.id),
            eq(libraryMemberships.userId, follows.userId),
          ),
        )
        .where(
          and(eq(follows.feedId, feed.id), eq(follows.notifyReleases, true)),
        );
  const auth = new AuthorizationService(db);
  const userIds: string[] = [];
  for (const row of recipients) {
    if (feed.ownerUserId && feed.ownerUserId !== row.id) continue;
    const permissions = await auth.loadUserPermissions(row.id);
    if (
      permissions.has(
        feed.showId ? PERMISSIONS.PODCASTS_READ : PERMISSIONS.COMICS_READ,
      )
    )
      userIds.push(row.id);
  }
  if (!userIds.length) return;
  await service.deliverDraft({
    recipient: { kind: "users", userIds },
    type: "publication.release",
    title: feed.showId ? "New podcast episodes" : "New comic releases",
    href:
      (feed.showId ? "/podcasts/" : "/comics/series/") +
      encodeURIComponent(recipients[0]!.slug),
    dedupeKey: "publication:" + feed.id + ":" + ids[0],
  });
}
