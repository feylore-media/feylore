import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import type { AppConfig } from "../../config.js";
import type { FileService } from "../files/service.js";
import { ComicPageDeliveryService } from "./page-delivery.js";
import * as schema from "../../db/schema.js";
import { ConflictError, NotFoundError } from "../../../shared/errors.js";
import type {
  ComicDetail,
  ComicListItem,
  ComicListQuery,
  ComicCreateInput,
  ComicSeriesDetail,
  ComicSeriesListItem,
  ComicSeriesListQuery,
  ComicStoryArcDetail,
  ComicStoryArcListItem,
  ComicStoryArcListQuery,
  ComicMissingIssue,
  ComicMissingIssueCreateInput,
  ComicCollectionEntry,
  ComicCollectionEntryCreateInput,
} from "../../../shared/comics.js";
import { generateUniqueEntityId } from "../../platform/media-identity/index.js";
import { parseComicNumber } from "../../../shared/comic-number.js";

export class ComicsService {
  private readonly pageDelivery: ComicPageDeliveryService | null;

  constructor(private readonly db: Database, files?: FileService, config?: AppConfig) {
    this.pageDelivery = files && config ? new ComicPageDeliveryService(db, files, config) : null;
  }

  getPageManifest(userId: string, comicId: string, representationId: string) {
    if (!this.pageDelivery) throw new Error("Comic page delivery is not configured");
    return this.pageDelivery.getManifest(userId, comicId, representationId);
  }

  getPage(userId: string, comicId: string, representationId: string, pageIndex: number) {
    if (!this.pageDelivery) throw new Error("Comic page delivery is not configured");
    return this.pageDelivery.getPage(userId, comicId, representationId, pageIndex);
  }

  async createForUser(userId: string, input: ComicCreateInput) {
    return this.db.transaction(async (tx) => {
      for (const source of input.externalSources) {
        if (!source.externalId) continue;
        const existing = await tx.query.comicExternalSources.findFirst({
          where: and(
            eq(schema.comicExternalSources.provider, source.provider),
            eq(schema.comicExternalSources.externalId, source.externalId),
          ),
        });
        if (!existing) continue;
        await tx.insert(schema.libraryMemberships).values({
          userId,
          targetType: "comic",
          targetId: existing.comicId,
        }).onConflictDoNothing();
        for (const alternate of input.externalSources) {
          await tx.insert(schema.comicExternalSources).values({
            id: randomUUID(),
            comicId: existing.comicId,
            provider: alternate.provider,
            externalId: alternate.externalId ?? null,
            url: alternate.url,
            language: alternate.language ?? null,
            translationGroup: alternate.translationGroup ?? null,
          }).onConflictDoNothing();
        }
        return { id: existing.comicId, deduplicated: true };
      }

      const id = await generateUniqueEntityId(async (candidate) =>
        (await tx.select({ id: schema.comics.id }).from(schema.comics).where(eq(schema.comics.id, candidate)).limit(1)).length > 0,
      );
      let seriesId: string | null = null;
      if (input.seriesTitle) {
        const normalized = input.seriesTitle.normalize("NFKC").trim().toLocaleLowerCase("en");
        const existingSeries = await tx
          .select({ id: schema.comicSeries.id })
          .from(schema.comicSeries)
          .where(sql`lower(trim(${schema.comicSeries.title})) = ${normalized}`)
          .limit(1);
        seriesId = existingSeries[0]?.id ?? randomUUID();
        if (!existingSeries[0]) {
          const seriesSlugBase = input.seriesTitle.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "series";
          await tx.insert(schema.comicSeries).values({
            id: seriesId,
            slug: `${seriesSlugBase}-${seriesId.slice(0, 8)}`,
            title: input.seriesTitle,
            sortTitle: input.seriesTitle,
            publisher: input.publisher ?? null,
            imprint: input.imprint ?? null,
            language: input.language ?? null,
          });
        }
      }
      const issueNumber = input.issueNumberText?.trim() || null;
      const issueSortKey = issueNumber ? parseComicNumber(issueNumber).sortKey : null;
      const slugBase = input.title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "comic";
      const slug = `${slugBase}-${id}`;
      await tx.insert(schema.comics).values({
        id,
        slug,
        title: input.title,
        sortTitle: input.title,
        seriesId,
        publicationKind: input.publicationKind,
        issueNumberText: issueNumber,
        issueSortKey,
        volumeNumber: input.volumeNumber ?? null,
        publisher: input.publisher ?? null,
        imprint: input.imprint ?? null,
        description: input.description ?? null,
        language: input.language ?? null,
        ageRating: input.ageRating ?? null,
        readingDirection: input.readingDirection,
        releaseDate: input.releaseDate ?? null,
        coverDate: input.coverDate ?? null,
        isCollectedEdition: input.isCollectedEdition,
      });
      if (input.tags.length) {
        await tx.insert(schema.comicMetadataTags).values(
          input.tags.map((tag) => ({ comicId: id, tagType: tag.type, name: tag.name, provenance: "user" })),
        ).onConflictDoNothing();
      }
      for (const title of new Set(input.storyArcs.map((value) => value.trim()).filter(Boolean))) {
        const existingArc = await tx
          .select({ id: schema.comicStoryArcs.id })
          .from(schema.comicStoryArcs)
          .where(sql`lower(trim(${schema.comicStoryArcs.title})) = ${title.toLocaleLowerCase("en")}`)
          .limit(1);
        const storyArcId = existingArc[0]?.id ?? randomUUID();
        if (!existingArc[0]) {
          const arcSlugBase = title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "story-arc";
          await tx.insert(schema.comicStoryArcs).values({ id: storyArcId, slug: `${arcSlugBase}-${storyArcId.slice(0, 8)}`, title });
        }
        await tx.insert(schema.comicStoryArcMembers).values({ storyArcId, comicId: id, sortOrder: 0 }).onConflictDoNothing();
      }
      if (input.externalSources.length) {
        await tx.insert(schema.comicExternalSources).values(
          input.externalSources.map((source) => ({
            id: randomUUID(),
            comicId: id,
            provider: source.provider,
            externalId: source.externalId ?? null,
            url: source.url,
            language: source.language ?? null,
            translationGroup: source.translationGroup ?? null,
          })),
        ).onConflictDoNothing();
      }
      await tx.insert(schema.libraryMemberships).values({ userId, targetType: "comic", targetId: id }).onConflictDoNothing();
      return { id, slug, deduplicated: false };
    });
  }

  async getPdfFile(userId: string, comicId: string, representationId: string) {
    const rows = await this.db
      .select({ representation: schema.representations, file: schema.files })
      .from(schema.comics)
      .innerJoin(schema.libraryMemberships, and(
        eq(schema.libraryMemberships.targetType, "comic"),
        eq(schema.libraryMemberships.targetId, schema.comics.id),
        eq(schema.libraryMemberships.userId, userId),
      ))
      .innerJoin(schema.creativeWorkExpressions, and(
        eq(schema.creativeWorkExpressions.workType, "comic"),
        eq(schema.creativeWorkExpressions.workId, schema.comics.id),
      ))
      .innerJoin(schema.creativeWorkManifestations, eq(schema.creativeWorkManifestations.expressionId, schema.creativeWorkExpressions.id))
      .innerJoin(schema.representations, eq(schema.representations.manifestationId, schema.creativeWorkManifestations.id))
      .innerJoin(schema.representationFiles, eq(schema.representationFiles.representationId, schema.representations.id))
      .innerJoin(schema.files, eq(schema.files.id, schema.representationFiles.fileId))
      .where(and(
        eq(schema.comics.id, comicId),
        eq(schema.representations.id, representationId),
        eq(schema.representations.status, "active"),
        eq(schema.representations.format, "pdf"),
      ))
      .orderBy(asc(schema.representationFiles.sortOrder))
      .limit(1);
    const source = rows[0];
    if (!source || source.file.missingAt) throw new NotFoundError("Comic PDF representation not found");
    return source.file;
  }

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

  async listStoryArcsForUser(userId: string, query: ComicStoryArcListQuery) {
    const where = and(
      eq(schema.libraryMemberships.userId, userId),
      eq(schema.libraryMemberships.targetType, "comic"),
      ...(query.q ? [ilike(schema.comicStoryArcs.title, `%${query.q}%`)] : []),
    );
    const [totalRow, rows] = await Promise.all([
      this.db
        .select({ total: sql<number>`count(distinct ${schema.comicStoryArcs.id})::int` })
        .from(schema.comicStoryArcs)
        .innerJoin(schema.comicStoryArcMembers, eq(schema.comicStoryArcMembers.storyArcId, schema.comicStoryArcs.id))
        .innerJoin(schema.comics, eq(schema.comics.id, schema.comicStoryArcMembers.comicId))
        .innerJoin(schema.libraryMemberships, and(
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.userId, userId),
        ))
        .where(where),
      this.db
        .select({
          arc: schema.comicStoryArcs,
          memberCount: sql<number>`count(distinct ${schema.comicStoryArcMembers.comicId})::int`,
        })
        .from(schema.comicStoryArcs)
        .innerJoin(schema.comicStoryArcMembers, eq(schema.comicStoryArcMembers.storyArcId, schema.comicStoryArcs.id))
        .innerJoin(schema.comics, eq(schema.comics.id, schema.comicStoryArcMembers.comicId))
        .innerJoin(schema.libraryMemberships, and(
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.userId, userId),
        ))
        .where(where)
        .groupBy(schema.comicStoryArcs.id)
        .orderBy(asc(schema.comicStoryArcs.title), asc(schema.comicStoryArcs.id))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
    ]);
    const total = totalRow[0]?.total ?? 0;
    return {
      items: rows.map(({ arc, memberCount }): ComicStoryArcListItem => ({
        id: arc.id,
        slug: arc.slug,
        title: arc.title,
        description: arc.description,
        memberCount,
      })),
      page: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) },
    };
  }

  async getStoryArcForUser(userId: string, ref: string, query: Pick<ComicListQuery, "page" | "limit">): Promise<ComicStoryArcDetail> {
    const rows = await this.db
      .select({ arc: schema.comicStoryArcs })
      .from(schema.comicStoryArcs)
      .innerJoin(schema.comicStoryArcMembers, eq(schema.comicStoryArcMembers.storyArcId, schema.comicStoryArcs.id))
      .innerJoin(schema.comics, eq(schema.comics.id, schema.comicStoryArcMembers.comicId))
      .innerJoin(schema.libraryMemberships, and(
        eq(schema.libraryMemberships.targetId, schema.comics.id),
        eq(schema.libraryMemberships.targetType, "comic"),
        eq(schema.libraryMemberships.userId, userId),
      ))
      .where(or(eq(schema.comicStoryArcs.id, ref), eq(schema.comicStoryArcs.slug, ref)))
      .limit(1);
    const arc = rows[0]?.arc;
    if (!arc) throw new NotFoundError("Comic story arc not found");
    const listing = await this.listForUser(userId, { ...query, storyArcId: arc.id });
    return {
      id: arc.id,
      slug: arc.slug,
      title: arc.title,
      description: arc.description,
      memberCount: listing.total,
      comics: listing.items,
      page: { page: listing.page, limit: listing.limit, total: listing.total, totalPages: listing.totalPages },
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

  async listMissingIssuesForUser(userId: string, seriesRef: string): Promise<ComicMissingIssue[]> {
    const series = await this.visibleSeries(userId, seriesRef);
    const rows = await this.db.query.comicMissingIssues.findMany({
      where: eq(schema.comicMissingIssues.seriesId, series.id),
      orderBy: [asc(schema.comicMissingIssues.issueSortKey)],
    });
    return rows.map((row) => ({
      id: row.id, seriesId: row.seriesId, issueNumberText: row.issueNumberText,
      publicationKind: row.publicationKind, releaseDate: row.releaseDate,
      source: row.source, createdAt: row.createdAt.toISOString(),
    }));
  }

  async addMissingIssueForUser(userId: string, seriesRef: string, input: ComicMissingIssueCreateInput): Promise<ComicMissingIssue> {
    const series = await this.visibleSeries(userId, seriesRef);
    const numberText = input.issueNumberText.trim();
    const sortKey = parseComicNumber(numberText).sortKey;
    const existing = await this.db.query.comicMissingIssues.findFirst({
      where: and(eq(schema.comicMissingIssues.seriesId, series.id), eq(schema.comicMissingIssues.issueSortKey, sortKey)),
    });
    if (existing) throw new ConflictError("A confirmed publication already exists for this series position");
    const [row] = await this.db.insert(schema.comicMissingIssues).values({
      id: randomUUID(), seriesId: series.id, issueNumberText: numberText,
      issueSortKey: sortKey, publicationKind: input.publicationKind,
      releaseDate: input.releaseDate ?? null, source: input.source,
    }).returning();
    if (!row) throw new Error("Failed to create missing issue");
    return {
      id: row.id, seriesId: row.seriesId, issueNumberText: row.issueNumberText,
      publicationKind: row.publicationKind, releaseDate: row.releaseDate,
      source: row.source, createdAt: row.createdAt.toISOString(),
    };
  }

  async removeMissingIssueForUser(userId: string, seriesRef: string, missingIssueId: string): Promise<void> {
    const series = await this.visibleSeries(userId, seriesRef);
    await this.db.delete(schema.comicMissingIssues).where(and(
      eq(schema.comicMissingIssues.id, missingIssueId),
      eq(schema.comicMissingIssues.seriesId, series.id),
    ));
  }

  async listCollectionEntriesForUser(userId: string, collectionRef: string): Promise<ComicCollectionEntry[]> {
    const collection = await this.getForUser(userId, collectionRef);
    if (!collection.isCollectedEdition) throw new NotFoundError("Collected edition not found");
    const rows = await this.db.select({ entry: schema.comicCollectionEntries, comic: schema.comics })
      .from(schema.comicCollectionEntries)
      .leftJoin(schema.comics, and(
        eq(schema.comics.id, schema.comicCollectionEntries.collectedComicId),
        sql`EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'comic' AND lm.target_id = ${schema.comics.id})`,
      ))
      .where(eq(schema.comicCollectionEntries.collectionComicId, collection.id))
      .orderBy(asc(schema.comicCollectionEntries.sortOrder), asc(schema.comicCollectionEntries.id));
    return rows.map(({ entry, comic }) => ({
      id: entry.id, collectedComicId: entry.collectedComicId,
      comic: comic ? { id: comic.id, slug: comic.slug, title: comic.title, issueNumberText: comic.issueNumberText } : null,
      seriesTitle: entry.seriesTitle, issueNumberText: entry.issueNumberText,
      coverageType: entry.coverageType as "full" | "partial" | "excerpt",
      pageStart: entry.pageStart, pageEnd: entry.pageEnd, notes: entry.notes, sortOrder: entry.sortOrder,
    }));
  }

  async addCollectionEntryForUser(userId: string, collectionRef: string, input: ComicCollectionEntryCreateInput): Promise<ComicCollectionEntry> {
    const collection = await this.getForUser(userId, collectionRef);
    if (!collection.isCollectedEdition) throw new NotFoundError("Collected edition not found");
    let collectedComic = null;
    if (input.collectedComicId) {
      collectedComic = await this.getForUser(userId, input.collectedComicId);
      if (collectedComic.id === collection.id) throw new ConflictError("A collected edition cannot collect itself");
    }
    const [entry] = await this.db.insert(schema.comicCollectionEntries).values({
      id: randomUUID(), collectionComicId: collection.id,
      collectedComicId: collectedComic?.id ?? null,
      seriesTitle: input.seriesTitle ?? null,
      issueNumberText: input.issueNumberText ?? null,
      coverageType: input.coverageType, pageStart: input.pageStart ?? null,
      pageEnd: input.pageEnd ?? null, notes: input.notes ?? null, sortOrder: input.sortOrder,
    }).returning();
    if (!entry) throw new Error("Failed to create collected-edition entry");
    return {
      id: entry.id, collectedComicId: collectedComic?.id ?? null,
      comic: collectedComic ? { id: collectedComic.id, slug: collectedComic.slug, title: collectedComic.title, issueNumberText: collectedComic.issueNumberText } : null,
      seriesTitle: entry.seriesTitle, issueNumberText: entry.issueNumberText,
      coverageType: entry.coverageType as "full" | "partial" | "excerpt",
      pageStart: entry.pageStart, pageEnd: entry.pageEnd, notes: entry.notes, sortOrder: entry.sortOrder,
    };
  }

  async removeCollectionEntryForUser(userId: string, collectionRef: string, entryId: string): Promise<void> {
    const collection = await this.getForUser(userId, collectionRef);
    if (!collection.isCollectedEdition) throw new NotFoundError("Collected edition not found");
    await this.db.delete(schema.comicCollectionEntries).where(and(
      eq(schema.comicCollectionEntries.id, entryId),
      eq(schema.comicCollectionEntries.collectionComicId, collection.id),
    ));
  }

  private async visibleSeries(userId: string, ref: string) {
    const [row] = await this.db.select({ series: schema.comicSeries }).from(schema.comicSeries)
      .innerJoin(schema.comics, eq(schema.comics.seriesId, schema.comicSeries.id))
      .innerJoin(schema.libraryMemberships, and(
        eq(schema.libraryMemberships.targetId, schema.comics.id),
        eq(schema.libraryMemberships.targetType, "comic"),
        eq(schema.libraryMemberships.userId, userId),
      ))
      .where(or(eq(schema.comicSeries.id, ref), eq(schema.comicSeries.slug, ref))).limit(1);
    if (!row) throw new NotFoundError("Comic series not found");
    return row.series;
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
      ...(query.storyArcId ? [sql`EXISTS (SELECT 1 FROM comic_story_arc_members am WHERE am.comic_id = ${schema.comics.id} AND am.story_arc_id = ${query.storyArcId})`] : []),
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

    const [reps, externalSources] = await Promise.all([
      this.db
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
      .orderBy(asc(schema.representations.createdAt)),
      this.db
        .select()
        .from(schema.comicExternalSources)
        .where(eq(schema.comicExternalSources.comicId, found.comic.id))
        .orderBy(asc(schema.comicExternalSources.provider), asc(schema.comicExternalSources.id)),
    ]);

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
      isCollectedEdition: comic.isCollectedEdition,
      representations: reps,
      externalSources,
    };
  }
}
