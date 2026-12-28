import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, eq, or, sql, inArray, isNull } from "drizzle-orm";
import { comicCreateSchema } from "../../../shared/comics.js";
import {
  discoveryInput,
  type Candidate,
} from "../../../shared/comic-discovery.js";
import { ValidationError, NotFoundError } from "../../../shared/errors.js";
import type { AppContext } from "../../context.js";
import * as s from "../../db/schema.js";
import { chapterUrl, lookup } from "./providers.js";
import { enrich, identityPredicate } from "./evidence.js";
import { SeriesSubscriptions } from "../subscriptions/series.js";

export const actionSchema = discoveryInput.extend({
  action: z.enum([
    "search",
    "detail",
    "wish",
    "remove",
    "acquire",
    "chapters",
    "subscribe",
    "identify",
  ]),
  target: z.string().max(150).optional(),
  chapter: z.string().uuid().optional(),
  number: z.string().trim().min(1).max(100).optional(),
  kind: comicCreateSchema.shape.publicationKind.optional(),
});
export const overrides = comicCreateSchema
  .pick({
    title: true,
    publisher: true,
    language: true,
    description: true,
    imprint: true,
    releaseDate: true,
  })
  .partial()
  .strict();
const w = s.comicDiscoveryWishes;
export class Discovery {
  constructor(private ctx: AppContext) {}
  async wishlist(userId: string) {
    return (
      await this.ctx.db.select().from(w).where(eq(w.userId, userId)).limit(100)
    ).map((row) => ({ ...row.candidate, wish: true }));
  }
  async describe(userId: string, items: Candidate[]) {
    const db = this.ctx.db;
    if (!items.length) return [];
    const chapterUrls = items
      .filter((item) => item.provider === "mangadex")
      .map((item) => chapterUrl(item.id));
    const feed = s.publicationSources,
      follow = s.publicationFollows;
    // Series-only searches need a single accessible representative, even for long runs.
    const numbered = items.some((item) => !!item.number);
    const [wishes, feeds, matches] = await Promise.all([
      db
        .select({ provider: w.provider, id: w.identifier })
        .from(w)
        .where(
          and(
            eq(w.userId, userId),
            inArray(
              w.identifier,
              items.map((item) => item.id),
            ),
          ),
        ),
      chapterUrls.length
        ? db
            .select({
              id: feed.id,
              url: feed.feedUrl,
              seriesId: feed.comicSeriesId,
              user: follow.userId,
              notify: follow.notifyReleases,
            })
            .from(feed)
            .leftJoin(
              follow,
              and(eq(follow.feedId, feed.id), eq(follow.userId, userId)),
            )
            .where(
              and(inArray(feed.feedUrl, chapterUrls), isNull(feed.ownerUserId)),
            )
        : [],
      db
        .selectDistinctOn(
          [
            s.comics.seriesId,
            ...(numbered ? [s.comics.issueNumberText] : []),
            s.comicSeriesIdentifiers.provider,
          ],
          {
            id: s.comics.id,
            slug: s.comics.slug,
            seriesId: s.comics.seriesId,
            number: s.comics.issueNumberText,
            title: s.comicSeries.title,
            year: s.comicSeries.startYear,
            provider: s.comicSeriesIdentifiers.provider,
            identifier: s.comicSeriesIdentifiers.identifier,
          },
        )
        .from(s.comics)
        .innerJoin(
          s.libraryMemberships,
          and(
            eq(s.libraryMemberships.userId, userId),
            eq(s.libraryMemberships.targetType, "comic"),
            eq(s.libraryMemberships.targetId, s.comics.id),
          ),
        )
        .innerJoin(s.comicSeries, eq(s.comicSeries.id, s.comics.seriesId))
        .leftJoin(
          s.comicSeriesIdentifiers,
          eq(s.comicSeriesIdentifiers.seriesId, s.comics.seriesId),
        )
        .where(
          or(
            ...items.map((item) =>
              and(
                or(
                  identityPredicate(item),
                  sql`lower(${s.comicSeries.title})=lower(${item.series})`,
                ),
                item.number
                  ? eq(s.comics.issueNumberText, item.number)
                  : undefined,
              ),
            ),
          ),
        )
        .limit(200),
    ]);
    return items.map((item) => {
      const candidates = matches.filter(
        (m) => !item.number || item.number === m.number,
      );
      const exact = candidates.find(
        (m) => m.provider && item.identifiers[m.provider] === m.identifier,
      );
      const similar = candidates.filter(
        (m) =>
          !m.provider &&
          m.title.toLowerCase() === item.series.toLowerCase() &&
          (!item.year || !m.year || item.year === m.year),
      );
      const row =
        exact ??
        (new Set(similar.map((m) => m.seriesId)).size === 1
          ? similar[0]
          : undefined);
      // A feed is visible only through a series already in this user's library.
      const source =
        row?.seriesId && item.provider === "mangadex"
          ? feeds.find(
              (f) =>
                f.seriesId === row.seriesId && f.url === chapterUrl(item.id),
            )
          : undefined;
      return {
        ...item,
        feed: source
          ? {
              id: source.id,
              following: source.user === userId,
              notify: source.notify ?? false,
            }
          : undefined,
        wish: wishes.some(
          (v) => v.provider === item.provider && v.id === item.id,
        ),
        match: row
          ? { id: row.id, seriesId: row.seriesId, slug: row.slug }
          : undefined,
      };
    });
  }
  async run(userId: string, input: z.infer<typeof actionSchema>) {
    const { db, comics, metadataPolicy } = this.ctx;
    const infra = this.ctx.metadataRegistry.infrastructure!;
    const { provider, id, action } = input;
    if (action === "remove" && id) {
      await db
        .delete(w)
        .where(
          and(
            eq(w.userId, userId),
            eq(w.provider, provider),
            eq(w.identifier, id),
          ),
        );
      return {};
    }
    const config = await this.ctx.metadata.getProviderRow(provider);
    if (config && !config.enabled)
      throw new ValidationError("Provider disabled");
    const retrieval =
      await this.ctx.metadataRegistry.datasets?.retrievalPolicy(provider);
    if (retrieval === "embedded-only" || retrieval === "local-only")
      throw new ValidationError("Provider requests disabled");
    const target = input.target
      ? await comics.getForUser(userId, input.target)
      : null;
    if (action === "identify" && !target)
      throw new NotFoundError("Select a publication");
    const { items } = await lookup(infra, userId, input, undefined, retrieval);
    if (action === "search") return this.describe(userId, items);
    const item = items.find((v) => v.id === id);
    if (!item) throw new NotFoundError("Refresh discovery results");
    if (action === "detail") return this.describe(userId, [item]);
    if (action === "wish") {
      await db
        .insert(w)
        .values({ userId, provider, identifier: item.id, candidate: item })
        .onConflictDoNothing();
      return {};
    }
    if (action === "identify" && target) {
      await enrich(db, metadataPolicy, target.id, item);
      await comics.refreshSearch(target.id);
      return { id: target.id };
    }
    if (
      (action === "chapters" || action === "subscribe" || input.chapter) &&
      provider !== "mangadex"
    )
      throw new ValidationError("Chapter discovery unavailable");
    const chapters =
      provider === "mangadex" &&
      (input.chapter || action === "chapters" || action === "subscribe")
        ? (
            await lookup(
              infra,
              userId,
              action === "subscribe" ? { ...input, page: 1 } : input,
              item.id,
              retrieval,
            )
          ).chapters
        : [];
    if (action === "chapters") return chapters;
    if (action === "subscribe") {
      const match = (await this.describe(userId, [item]))[0]?.match;
      if (!match?.seriesId)
        throw new NotFoundError("Identify an accessible series first");
      return new SeriesSubscriptions(db, comics).manga(
        userId,
        match.seriesId,
        item.id,
        "MangaDex - " + item.title,
        chapters,
      );
    }
    const chapter = chapters.find((c) => c.releaseKey === input.chapter);
    if (input.chapter && !chapter)
      throw new NotFoundError("Refresh chapter list");
    const number = chapter
      ? chapter.issueNumber
      : (item.number ?? input.number);
    if (!chapter && !item.number && !input.number)
      throw new ValidationError("Enter a publication number");
    const kind = chapter
      ? "chapter"
      : item.collected
        ? "trade_paperback"
        : provider === "metron"
          ? "issue"
          : (input.kind ?? "volume");
    const result = await comics.createForUser(
      userId,
      comicCreateSchema.parse({
        title: chapter
          ? item.series + " - " + chapter.title
          : item.number
            ? item.title
            : item.series + " #" + number,
        seriesTitle: item.series,
        issueNumberText: number ?? undefined,
        publicationKind: kind,
        isCollectedEdition: [
          "trade_paperback",
          "omnibus",
          "hardcover",
          "tankobon",
        ].includes(kind),
        volumeNumber: item.volume,
        coverDate: item.coverDate,
        description: item.description,
        publisher: item.publisher,
        imprint: item.imprint,
        language: chapter?.language ?? item.language,
        storyArcs: item.arcs,
        releaseDate:
          chapter?.publishedAt?.slice(0, 10) ??
          (item.number ? item.date : undefined),
        externalSources: [
          chapter
            ? {
                provider: "mangadex_chapter",
                externalId: chapter.releaseKey,
                url: chapter.destination,
                language: chapter.language ?? undefined,
                translationGroup: chapter.translationGroup ?? undefined,
              }
            : {
                provider,
                externalId: item.number
                  ? item.id
                  : [item.id, kind, number].join(":"),
                url: item.url,
              },
        ],
      }),
      undefined,
      item,
    );
    return result;
  }
  async manual(userId: string, ref: string, patch: z.infer<typeof overrides>) {
    const comic = await this.ctx.comics.getForUser(userId, ref);
    await this.ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(s.comics)
        .where(eq(s.comics.id, comic.id))
        .for("update");
      if (!row) throw new NotFoundError("Publication unavailable");
      const state = row.providerEvidence ?? {
        sources: {},
        selected: {},
        manual: [],
      };
      for (const [key, value] of Object.entries(patch)) {
        const field = key === "releaseDate" ? "publicationDate" : key;
        const override = { value, setByUserId: userId, createdAt: new Date() };
        await tx
          .insert(s.fieldOverrides)
          .values({
            id: randomUUID(),
            subjectType: "comic",
            subjectId: comic.id,
            field,
            ...override,
          })
          .onConflictDoUpdate({
            target: [
              s.fieldOverrides.subjectType,
              s.fieldOverrides.subjectId,
              s.fieldOverrides.field,
            ],
            set: override,
          });
        state.selected[field] = "manual";
      }
      state.manual = [
        ...new Set([
          ...state.manual,
          ...Object.keys(patch).map((k) =>
            k === "releaseDate" ? "publicationDate" : k,
          ),
        ]),
      ];
      await tx
        .update(s.comics)
        .set({
          ...patch,
          sortTitle: patch.title,
          providerEvidence: state,
          updatedAt: new Date(),
        })
        .where(eq(s.comics.id, comic.id));
    });
    await this.ctx.comics.refreshSearch(comic.id);
  }
}
