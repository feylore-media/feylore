import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError } from "../../../shared/errors.js";
import type {
  ComicDetail,
  ComicListItem,
  ComicListQuery,
  ComicSeriesDetail,
  ComicSeriesListItem,
  ComicSeriesListQuery,
} from "../../../shared/comics.js";

export class ComicsService {
  constructor(private readonly db: Database) {}

  async listSeriesForUser(userId: string, query: ComicSeriesListQuery) {
    const isFollowing = sql<boolean>`EXISTS (
      SELECT 1 FROM comic_series_follows sf
      WHERE sf.user_id = ${userId} AND sf.series_id = ${schema.comicSeries.id}
    )`;
    const filters = [
      eq(schema.libraryMemberships.userId, userId),
      eq(schema.libraryMemberships.targetType, "comic"),
      ...(query.q ? [ilike(schema.comicSeries.title, `%${query.q}%`)] : []),
      ...(query.following ? [isFollowing] : []),
    ];
    const where = and(...filters);
    const [totalRow, rows] = await Promise.all([
      this.db
        .select({ total: sql<number>`count(distinct ${schema.comicSeries.id})::int` })
        .from(schema.comicSeries)
        .innerJoin(schema.comics, eq(schema.comics.seriesId, schema.comicSeries.id))
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.targetId, schema.comics.id),
            eq(schema.libraryMemberships.targetType, "comic"),
            eq(schema.libraryMemberships.userId, userId),
          ),
        )
        .where(where),
      this.db
        .select({
          series: schema.comicSeries,
          visibleComicCount: sql<number>`count(distinct ${schema.comics.id})::int`,
          isFollowing,
        })
        .from(schema.comicSeries)
        .innerJoin(schema.comics, eq(schema.comics.seriesId, schema.comicSeries.id))
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.targetId, schema.comics.id),
            eq(schema.libraryMemberships.targetType, "comic"),
            eq(schema.libraryMemberships.userId, userId),
          ),
        )
        .where(where)
        .groupBy(schema.comicSeries.id)
        .orderBy(asc(schema.comicSeries.sortTitle), asc(schema.comicSeries.id))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
    ]);
    const total = totalRow[0]?.total ?? 0;
    return {
      items: rows.map(({ series, visibleComicCount, isFollowing }): ComicSeriesListItem => ({
        id: series.id,
        slug: series.slug,
        title: series.title,
        sortTitle: series.sortTitle,
        publisher: series.publisher,
        startYear: series.startYear,
        endYear: series.endYear,
        status: series.status,
        publicationTradition: series.publicationTradition,
        coverFileId: series.coverFileId,
        visibleComicCount,
        isFollowing,
      })),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  async followSeries(userId: string, seriesId: string): Promise<void> {
    const visible = await this.db
      .select({ id: schema.comicSeries.id })
      .from(schema.comicSeries)
      .innerJoin(schema.comics, eq(schema.comics.seriesId, schema.comicSeries.id))
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .where(eq(schema.comicSeries.id, seriesId))
      .limit(1);
    if (!visible[0]) throw new NotFoundError("Comic series not found");
    await this.db
      .insert(schema.comicSeriesFollows)
      .values({ userId, seriesId })
      .onConflictDoNothing();
  }

  async getSeriesForUser(
    userId: string,
    ref: string,
    query: Pick<ComicListQuery, "page" | "limit"> = { page: 1, limit: 42 },
  ): Promise<ComicSeriesDetail> {
    const rows = await this.db
      .select({ series: schema.comicSeries })
      .from(schema.comicSeries)
      .innerJoin(schema.comics, eq(schema.comics.seriesId, schema.comicSeries.id))
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .where(or(eq(schema.comicSeries.id, ref), eq(schema.comicSeries.slug, ref)))
      .limit(1);
    const found = rows[0]?.series;
    if (!found) throw new NotFoundError("Comic series not found");

    const [listed, follows] = await Promise.all([
      this.listForUser(userId, { seriesId: found.id, ...query }),
      this.db
        .select({ seriesId: schema.comicSeriesFollows.seriesId })
        .from(schema.comicSeriesFollows)
        .where(
          and(
            eq(schema.comicSeriesFollows.userId, userId),
            eq(schema.comicSeriesFollows.seriesId, found.id),
          ),
        )
        .limit(1),
    ]);
    return {
      series: {
        id: found.id,
        slug: found.slug,
        title: found.title,
        sortTitle: found.sortTitle,
        publisher: found.publisher,
        startYear: found.startYear,
        endYear: found.endYear,
        status: found.status,
        publicationTradition: found.publicationTradition,
        coverFileId: found.coverFileId,
        visibleComicCount: listed.total,
        isFollowing: follows.length > 0,
      },
      comics: listed.items,
      isFollowing: follows.length > 0,
      page: {
        page: listed.page,
        limit: listed.limit,
        total: listed.total,
        totalPages: listed.totalPages,
      },
    };
  }

  async unfollowSeries(userId: string, seriesId: string): Promise<void> {
    await this.db
      .delete(schema.comicSeriesFollows)
      .where(
        and(
          eq(schema.comicSeriesFollows.userId, userId),
          eq(schema.comicSeriesFollows.seriesId, seriesId),
        ),
      );
  }

  async listForUser(userId: string, query: ComicListQuery): Promise<{
    items: ComicListItem[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }> {
    const filters = [
      eq(schema.libraryMemberships.userId, userId),
      eq(schema.libraryMemberships.targetType, "comic"),
      ...(query.seriesId ? [eq(schema.comics.seriesId, query.seriesId)] : []),
      ...(query.publicationKind ? [eq(schema.comics.publicationKind, query.publicationKind)] : []),
      ...(query.q ? [ilike(schema.comics.title, `%${query.q}%`)] : []),
    ];
    const where = and(...filters);
    const [totalRow, rows] = await Promise.all([
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(schema.comics)
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.targetId, schema.comics.id),
            eq(schema.libraryMemberships.targetType, "comic"),
            eq(schema.libraryMemberships.userId, userId),
          ),
        )
        .where(where),
      this.db
        .select({
          comic: schema.comics,
          seriesId: schema.comicSeries.id,
          seriesSlug: schema.comicSeries.slug,
          seriesTitle: schema.comicSeries.title,
          addedAt: schema.libraryMemberships.addedAt,
          representationCount: sql<number>`(
            SELECT count(*)::int
            FROM creative_work_expressions e
            JOIN creative_work_manifestations m ON m.expression_id = e.id
            JOIN representations r ON r.manifestation_id = m.id
            WHERE e.work_type = 'comic' AND e.work_id = ${schema.comics.id}
              AND r.status = 'active'
          )`,
        })
        .from(schema.comics)
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.targetId, schema.comics.id),
            eq(schema.libraryMemberships.targetType, "comic"),
            eq(schema.libraryMemberships.userId, userId),
          ),
        )
        .leftJoin(schema.comicSeries, eq(schema.comicSeries.id, schema.comics.seriesId))
        .where(where)
        .orderBy(asc(schema.comics.sortTitle), asc(schema.comics.id))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
    ]);

    const total = totalRow[0]?.total ?? 0;
    return {
      items: rows.map(({ comic, seriesId, seriesSlug, seriesTitle, addedAt, representationCount }) => ({
        id: comic.id,
        slug: comic.slug,
        title: comic.title,
        sortTitle: comic.sortTitle,
        publicationKind: comic.publicationKind,
        issueNumberText: comic.issueNumberText,
        coverFileId: comic.coverFileId,
        series: seriesId && seriesSlug && seriesTitle ? { id: seriesId, slug: seriesSlug, title: seriesTitle } : null,
        representationCount,
        addedAt: addedAt.toISOString(),
      })),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  async getForUser(userId: string, ref: string): Promise<ComicDetail> {
    const row = await this.db
      .select({ comic: schema.comics, series: schema.comicSeries, addedAt: schema.libraryMemberships.addedAt })
      .from(schema.comics)
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .leftJoin(schema.comicSeries, eq(schema.comicSeries.id, schema.comics.seriesId))
      .where(or(eq(schema.comics.id, ref), eq(schema.comics.slug, ref)))
      .limit(1);
    const found = row[0];
    if (!found) throw new NotFoundError("Comic not found");

    const reps = await this.db
      .select({
        id: schema.representations.id,
        format: schema.representations.format,
        status: schema.representations.status,
        pageCount: schema.comicRepresentationDetails.pageCount,
        fileCount: sql<number>`count(${schema.representationFiles.fileId})::int`,
      })
      .from(schema.creativeWorkExpressions)
      .innerJoin(schema.creativeWorkManifestations, eq(schema.creativeWorkManifestations.expressionId, schema.creativeWorkExpressions.id))
      .innerJoin(schema.representations, eq(schema.representations.manifestationId, schema.creativeWorkManifestations.id))
      .leftJoin(schema.comicRepresentationDetails, eq(schema.comicRepresentationDetails.representationId, schema.representations.id))
      .leftJoin(schema.representationFiles, eq(schema.representationFiles.representationId, schema.representations.id))
      .where(and(eq(schema.creativeWorkExpressions.workType, "comic"), eq(schema.creativeWorkExpressions.workId, found.comic.id)))
      .groupBy(schema.representations.id, schema.comicRepresentationDetails.pageCount)
      .orderBy(asc(schema.representations.createdAt));

    const comic = found.comic;
    return {
      id: comic.id,
      slug: comic.slug,
      title: comic.title,
      sortTitle: comic.sortTitle,
      publicationKind: comic.publicationKind,
      issueNumberText: comic.issueNumberText,
      coverFileId: comic.coverFileId,
      series: found.series ? { id: found.series.id, slug: found.series.slug, title: found.series.title } : null,
      representationCount: reps.filter((rep) => rep.status === "active").length,
      addedAt: found.addedAt.toISOString(),
      description: comic.description,
      publisher: comic.publisher,
      imprint: comic.imprint,
      language: comic.language,
      readingDirection:
        comic.readingDirection === "ltr" || comic.readingDirection === "rtl"
          ? comic.readingDirection
          : "inherit",
      representations: reps,
    };
  }
}
