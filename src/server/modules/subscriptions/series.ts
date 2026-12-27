import { chapterUrl } from "../comics/providers.js";
import type { Chapter } from "../../../shared/comic-discovery.js";
import { registerSource } from "./registration.js";
import { randomUUID } from "node:crypto";
import { and, eq, isNull, or, sql, desc } from "drizzle-orm";
import type { z } from "zod";
import type { Database } from "../../db/client.js";
import {
  publicationSources as sources,
  publicationReleases as releases,
  publicationFollows as follows,
} from "../../db/schema.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { comicCreateSchema } from "../../../shared/comics.js";
import type {
  publicationFollowSchema,
  registerPublicationSchema,
} from "../../../shared/publication-subscriptions.js";
import type { ComicsService } from "../comics/service.js";
import { discoverFeed, parseReleases } from "./feed.js";
import { computeNextFetchAt } from "./sync.js";

export class SeriesSubscriptions {
  constructor(
    private db: Database,
    private comics: ComicsService,
  ) {}
  private visible(userId: string, seriesId: string) {
    return and(
      eq(sources.comicSeriesId, seriesId),
      or(isNull(sources.ownerUserId), eq(sources.ownerUserId, userId)),
    );
  }
  private async source(userId: string, seriesId: string, id: string) {
    await this.comics.visibleSeries(userId, seriesId);
    const [feed] = await this.db
      .select()
      .from(sources)
      .where(and(this.visible(userId, seriesId), eq(sources.id, id)));
    if (!feed?.publicationKind) throw new NotFoundError("Source not found");
    return feed;
  }
  async list(userId: string, seriesId: string) {
    await this.comics.visibleSeries(userId, seriesId);
    return this.db
      .select({
        id: sources.id,
        title: sources.feedTitle,
        kind: sources.publicationKind,
        private: sql<boolean>`${sources.ownerUserId} is not null`,
        following: sql<boolean>`${follows.userId} is not null`,
        notify: sql<boolean>`coalesce(${follows.notifyReleases},false)`,
        failed: sql<boolean>`${sources.consecutiveFailures}>0`,
        nextFetchAt: sources.nextFetchAt,
      })
      .from(sources)
      .leftJoin(
        follows,
        and(eq(follows.feedId, sources.id), eq(follows.userId, userId)),
      )
      .where(this.visible(userId, seriesId))
      .orderBy(sources.feedTitle, sources.id)
      .limit(100);
  }
  async register(
    userId: string,
    seriesId: string,
    input: z.infer<typeof registerPublicationSchema>,
  ) {
    await this.comics.visibleSeries(userId, seriesId);
    let response, parsed;
    try {
      response = await discoverFeed(input.url);
      if (response.status !== 200) throw new Error();
      parsed = await parseReleases(
        response.body,
        response.finalUrl ?? response.feedUrl,
      );
    } catch {
      throw new ValidationError("Could not load an RSS or Atom feed");
    }
    return this.persist(userId, seriesId, input, response, parsed);
  }
  async manga(
    userId: string,
    seriesId: string,
    id: string,
    title: string,
    items: Chapter[],
  ) {
    await this.comics.visibleSeries(userId, seriesId);
    return this.persist(
      userId,
      seriesId,
      { kind: "chapter", private: false },
      { feedUrl: chapterUrl(id), headers: new Headers() },
      {
        title,
        releases: items.map((chapter) => ({
          ...chapter,
          publishedAt: chapter.publishedAt
            ? new Date(chapter.publishedAt)
            : null,
          chapterDetails: chapter,
        })),
      },
    );
  }
  private async persist(
    userId: string,
    seriesId: string,
    input: { kind: "chapter" | "issue"; private: boolean },
    response: { feedUrl: string; headers: Headers },
    parsed: Awaited<ReturnType<typeof parseReleases>>,
  ) {
    const { feedUrl, headers } = response;
    const ownerUserId = input.private ? userId : null;
    return registerSource(
      this.db,
      feedUrl,
      ownerUserId,
      async (tx, existing) => {
        if (
          existing &&
          (existing.comicSeriesId !== seriesId ||
            existing.publicationKind !== input.kind)
        )
          throw new ConflictError(
            "This feed is already registered for another publication",
          );
        const feedId = existing?.id ?? randomUUID();
        if (!existing) {
          await tx.insert(sources).values({
            id: feedId,
            feedUrl,
            ownerUserId,
            comicSeriesId: seriesId,
            publicationKind: input.kind,
            feedTitle: parsed.title,
            lastFetchedAt: new Date(),
            lastHttpStatus: 200,
            etag: headers.get("etag"),
            lastModified: headers.get("last-modified"),
            nextFetchAt: computeNextFetchAt({
              refreshIntervalMinutes: 360,
              consecutiveFailures: 0,
            }),
          });
          if (parsed.releases.length)
            await tx.insert(releases).values(
              parsed.releases.map((item) => ({
                ...item,
                feedId,
                id: randomUUID(),
              })),
            );
        }
        await tx
          .insert(follows)
          .values({ feedId, userId })
          .onConflictDoNothing();
        return { id: feedId, created: !existing };
      },
    );
  }
  async follow(
    userId: string,
    seriesId: string,
    feedId: string,
    input: z.infer<typeof publicationFollowSchema>,
  ) {
    await this.source(userId, seriesId, feedId);
    if (!input.following)
      await this.db
        .delete(follows)
        .where(and(eq(follows.feedId, feedId), eq(follows.userId, userId)));
    else
      await this.db
        .insert(follows)
        .values({ feedId, userId, notifyReleases: input.notify })
        .onConflictDoUpdate({
          target: [follows.feedId, follows.userId],
          set: { notifyReleases: input.notify },
        });
  }
  async history(
    userId: string,
    seriesId: string,
    feedId: string,
    page: number,
  ) {
    await this.source(userId, seriesId, feedId);
    return this.db
      .select({
        id: releases.id,
        title: releases.title,
        destination: releases.destination,
        chapterDetails: releases.chapterDetails,
        publishedAt: releases.publishedAt,
      })
      .from(releases)
      .where(eq(releases.feedId, feedId))
      .orderBy(
        desc(sql`coalesce(${releases.publishedAt},${releases.discoveredAt})`),
        releases.id,
      )
      .limit(30)
      .offset((page - 1) * 30);
  }
  async add(userId: string, seriesId: string, feedId: string, id: string) {
    const feed = await this.source(userId, seriesId, feedId);
    if (feed.ownerUserId)
      throw new ValidationError(
        "Private destinations cannot be published to the shared catalog",
      );
    const [row] = await this.db
      .select()
      .from(releases)
      .where(and(eq(releases.feedId, feedId), eq(releases.id, id)));
    if (!row) throw new NotFoundError("Release not found");
    return this.comics.createForUser(
      userId,
      comicCreateSchema.parse({
        title: row.title,
        issueNumberText: row.chapterDetails?.issueNumber ?? undefined,
        language: row.chapterDetails?.language ?? undefined,
        publicationKind: feed.publicationKind,
        releaseDate: row.publishedAt?.toISOString().slice(0, 10),
        externalSources: [
          {
            provider: row.chapterDetails
              ? "mangadex_chapter"
              : "publication_feed",
            language: row.chapterDetails?.language ?? undefined,
            translationGroup: row.chapterDetails?.translationGroup ?? undefined,
            externalId: row.chapterDetails
              ? row.releaseKey
              : feedId + "-" + row.releaseKey,
            url: row.destination,
          },
        ],
      }),
      seriesId,
    );
  }
}
