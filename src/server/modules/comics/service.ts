import { comicCompleted, comicReadingStates } from "./reading-relationships.js";
import { validateLayout } from "./page-layout.js";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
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
  ComicInferredGap,
  ComicPageCorrectionInput,
} from "../../../shared/comics.js";
import { generateUniqueEntityId } from "../../platform/media-identity/index.js";
import { parseComicNumber } from "../../../shared/comic-number.js";
import type { SearchIndex } from "../search/types.js";
import { deriveComicCollectionCoverage } from "./collection-coverage.js";

import { attachEvidence, resolveSeries } from "./evidence.js";
import type { Candidate } from "../../../shared/comic-discovery.js";
export class ComicsService {
  private readonly pageDelivery: ComicPageDeliveryService | null;

  constructor(
    private readonly db: Database,
    files?: FileService,
    config?: AppConfig,
    private readonly search?: SearchIndex,
  ) {
    this.pageDelivery =
      files && config ? new ComicPageDeliveryService(db, files, config) : null;
  }

  async getComicInfoForUser(
    userId: string,
    ref: string,
  ): Promise<Record<string, unknown>> {
    const [row] = await this.db
      .select({ comic: schema.comics, series: schema.comicSeries.title })
      .from(schema.comics)
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .leftJoin(
        schema.comicSeries,
        eq(schema.comicSeries.id, schema.comics.seriesId),
      )
      .where(or(eq(schema.comics.id, ref), eq(schema.comics.slug, ref)))
      .limit(1);
    if (!row) throw new NotFoundError("Comic not found");
    const c = row.comic;
    const credits = await this.db
      .select({ role: schema.personCredits.role, name: schema.people.name })
      .from(schema.personCredits)
      .innerJoin(
        schema.people,
        eq(schema.people.id, schema.personCredits.peopleId),
      )
      .where(
        and(
          eq(schema.personCredits.targetId, c.id),
          eq(schema.personCredits.targetType, "comic"),
        ),
      )
      .orderBy(asc(schema.personCredits.sortOrder));
    const metadata: Record<string, unknown> = { ...c.comicInfoJson };
    for (const [key, value] of Object.entries({
      title: c.title,
      series: row.series,
      seriesNumber: c.issueNumberText,
      description: c.description,
      volume: c.volumeNumber,
      publisher: c.publisher,
      imprint: c.imprint,
      ageRating: c.ageRating,
      language: c.language,
    }))
      if (value != null) metadata[key] = value;
    if (credits.length) metadata.creatorCredits = credits;
    if (c.releaseDate) {
      const [year, month, day] = c.releaseDate.split("-").map(Number);
      Object.assign(metadata, { year, month, day });
    }
    const overrides = await this.db
      .select()
      .from(schema.fieldOverrides)
      .where(
        and(
          eq(schema.fieldOverrides.subjectType, "comic"),
          eq(schema.fieldOverrides.subjectId, c.id),
        ),
      );
    for (const override of overrides)
      if (
        [
          "title",
          "publisher",
          "imprint",
          "description",
          "language",
          "ageRating",
        ].includes(override.field) &&
        typeof override.value === "string"
      )
        metadata[override.field] = override.value;
    return metadata;
  }

  async ensureRepresentationAccess(
    userId: string,
    representationId: string,
  ): Promise<void> {
    const [row] = await this.db
      .select({ id: schema.representations.id })
      .from(schema.comics)
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .innerJoin(
        schema.creativeWorkExpressions,
        and(
          eq(schema.creativeWorkExpressions.workType, "comic"),
          eq(schema.creativeWorkExpressions.workId, schema.comics.id),
        ),
      )
      .innerJoin(
        schema.creativeWorkManifestations,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .innerJoin(
        schema.representations,
        eq(
          schema.representations.manifestationId,
          schema.creativeWorkManifestations.id,
        ),
      )
      .where(
        and(
          eq(schema.representations.id, representationId),
          eq(schema.representations.status, "active"),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundError("Comic representation not found");
  }

  async listDownloadFilesForUser(
    userId: string,
    comicId: string,
    representationId: string,
  ) {
    const rows = await this.db
      .select({ fileId: schema.files.id, missingAt: schema.files.missingAt })
      .from(schema.comics)
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .innerJoin(
        schema.creativeWorkExpressions,
        and(
          eq(schema.creativeWorkExpressions.workType, "comic"),
          eq(schema.creativeWorkExpressions.workId, schema.comics.id),
        ),
      )
      .innerJoin(
        schema.creativeWorkManifestations,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .innerJoin(
        schema.representations,
        eq(
          schema.representations.manifestationId,
          schema.creativeWorkManifestations.id,
        ),
      )
      .innerJoin(
        schema.representationFiles,
        eq(
          schema.representationFiles.representationId,
          schema.representations.id,
        ),
      )
      .innerJoin(
        schema.files,
        eq(schema.files.id, schema.representationFiles.fileId),
      )
      .where(
        and(
          eq(schema.comics.id, comicId),
          eq(schema.representations.id, representationId),
          eq(schema.representations.status, "active"),
        ),
      );
    const files = rows.filter((row) => !row.missingAt).map((row) => row.fileId);
    if (!files.length)
      throw new NotFoundError("Comic representation not found");
    return files;
  }

  async updatePageCorrectionsForUser(
    userId: string,
    comicId: string,
    representationId: string,
    input: ComicPageCorrectionInput,
  ) {
    if (!this.pageDelivery)
      throw new Error("Comic page delivery is not configured");
    const manifest = await this.pageDelivery.getManifest(
      userId,
      comicId,
      representationId,
    );
    if (
      input.contentRevision &&
      manifest.contentRevision !== input.contentRevision
    )
      throw new ConflictError("Archive changed, reload the page list");
    const layout = {
      order: input.order ?? manifest.layout?.order,
      edits: input.edits ?? manifest.layout?.edits,
    };
    validateLayout(layout, manifest.sourceCount);
    const valid = (index: number) =>
      Number.isSafeInteger(index) && index >= 0 && index < manifest.sourceCount;
    if (input.excludedPageIndices.some((index) => !valid(index)))
      throw new NotFoundError("Comic page not found");
    if (
      input.manualCoverPageIndex != null &&
      !valid(input.manualCoverPageIndex)
    )
      throw new NotFoundError("Comic cover page not found");
    if (
      input.manualCoverPageIndex != null &&
      input.excludedPageIndices.includes(input.manualCoverPageIndex)
    ) {
      throw new ConflictError(
        "The selected cover page cannot also be excluded",
      );
    }
    const [row] = await this.db
      .insert(schema.comicRepresentationDetails)
      .values({
        representationId,
        layout,
        pageCount:
          manifest.sourceCount +
          (layout.edits?.filter((e) => e.split).length ?? 0),
        excludedPageIndices: input.excludedPageIndices,
        manualCoverPageIndex: input.manualCoverPageIndex,
        contentRevision: manifest.contentRevision,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.comicRepresentationDetails.representationId,
        set: {
          layout,
          pageCount:
            manifest.sourceCount +
            (layout.edits?.filter((e) => e.split).length ?? 0),
          excludedPageIndices: input.excludedPageIndices,
          manualCoverPageIndex: input.manualCoverPageIndex,
          contentRevision: manifest.contentRevision,
          updatedAt: new Date(),
        },
      })
      .returning();
    return {
      representationId,
      layout,
      contentRevision: row?.contentRevision,
      excludedPageIndices: input.excludedPageIndices,
      manualCoverPageIndex: input.manualCoverPageIndex,
    };
  }

  getPageManifest(userId: string, comicId: string, representationId: string) {
    if (!this.pageDelivery)
      throw new Error("Comic page delivery is not configured");
    return this.pageDelivery.getManifest(userId, comicId, representationId);
  }

  getPage(
    userId: string,
    comicId: string,
    representationId: string,
    pageIndex: number,
  ) {
    if (!this.pageDelivery)
      throw new Error("Comic page delivery is not configured");
    return this.pageDelivery.getPage(
      userId,
      comicId,
      representationId,
      pageIndex,
    );
  }

  async getCoverPage(
    userId: string,
    comicId: string,
    representationId: string,
  ) {
    if (!this.pageDelivery)
      throw new Error("Comic page delivery is not configured");
    const manifest = await this.pageDelivery.getManifest(
      userId,
      comicId,
      representationId,
    );
    const pageIndex =
      manifest.manualCoverPageIndex ??
      manifest.pages.find((page) => !page.excluded)?.pageIndex;
    if (pageIndex == null)
      throw new NotFoundError("Comic cover page not found");
    return this.pageDelivery.getPage(
      userId,
      comicId,
      representationId,
      pageIndex,
    );
  }

  async createForUser(
    userId: string,
    input: ComicCreateInput,
    boundSeriesId?: string,
    candidate?: Candidate,
  ) {
    if (boundSeriesId) await this.visibleSeries(userId, boundSeriesId);
    const result = await this.db.transaction(async (tx) => {
      const identified = candidate
        ? await resolveSeries(tx, candidate)
        : undefined;
      if (boundSeriesId || candidate) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${input.externalSources[0]!.externalId!},0))`,
        );
      }
      for (const source of input.externalSources) {
        if (!source.externalId) continue;
        const existing = await tx.query.comicExternalSources.findFirst({
          where: and(
            eq(schema.comicExternalSources.provider, source.provider),
            eq(schema.comicExternalSources.externalId, source.externalId),
          ),
        });
        if (!existing) continue;
        await tx
          .insert(schema.libraryMemberships)
          .values({
            userId,
            targetType: "comic",
            targetId: existing.comicId,
          })
          .onConflictDoNothing();
        for (const alternate of input.externalSources) {
          await tx
            .insert(schema.comicExternalSources)
            .values({
              id: randomUUID(),
              comicId: existing.comicId,
              provider: alternate.provider,
              externalId: alternate.externalId ?? null,
              url: alternate.url,
              language: alternate.language ?? null,
              translationGroup: alternate.translationGroup ?? null,
            })
            .onConflictDoNothing();
        }
        return { id: existing.comicId, deduplicated: true };
      }

      const id = await generateUniqueEntityId(
        async (candidate) =>
          (
            await tx
              .select({ id: schema.comics.id })
              .from(schema.comics)
              .where(eq(schema.comics.id, candidate))
              .limit(1)
          ).length > 0,
      );
      let seriesId: string | null = boundSeriesId ?? identified ?? null;
      if (input.seriesTitle && !seriesId) {
        const normalized = input.seriesTitle
          .normalize("NFKC")
          .trim()
          .toLocaleLowerCase("en");
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${"series:" + normalized},0))`,
        );
        const existingSeries = await tx
          .select({ id: schema.comicSeries.id })
          .from(schema.comicSeries)
          .where(
            and(
              sql`lower(trim(${schema.comicSeries.title})) = ${normalized}`,
              candidate
                ? sql`not exists(select 1 from comic_series_identifiers i where i.series_id=${schema.comicSeries.id})`
                : undefined,
              candidate?.year
                ? sql`(${schema.comicSeries.startYear} is null or ${schema.comicSeries.startYear}=${candidate.year})`
                : undefined,
            ),
          )
          .limit(2);
        if (candidate && existingSeries.length > 1)
          throw new ConflictError("Ambiguous publication run");
        seriesId = existingSeries[0]?.id ?? randomUUID();
        if (!existingSeries[0]) {
          const seriesSlugBase =
            input.seriesTitle
              .normalize("NFKD")
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "") || "series";
          await tx.insert(schema.comicSeries).values({
            id: seriesId,
            slug: `${seriesSlugBase}-${seriesId.slice(0, 8)}`,
            title: input.seriesTitle,
            sortTitle: input.seriesTitle,
            startYear: candidate?.year,
            publicationTradition:
              candidate && candidate.provider !== "metron"
                ? "manga"
                : "western",
            publisher: input.publisher ?? null,
            imprint: input.imprint ?? null,
            language: input.language ?? null,
          });
        }
      }
      const issueNumber = input.issueNumberText?.trim() || null;
      if (seriesId && issueNumber && (candidate || boundSeriesId)) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${seriesId + ":" + input.publicationKind + ":" + issueNumber},0))`,
        );
        const matches = await tx
          .select({ id: schema.comics.id })
          .from(schema.comics)
          .where(
            and(
              eq(schema.comics.seriesId, seriesId),
              eq(schema.comics.publicationKind, input.publicationKind),
              eq(schema.comics.issueNumberText, issueNumber),
            ),
          )
          .limit(2);
        if (matches.length > 1)
          throw new ConflictError("Ambiguous publication");
        if (matches[0]) {
          const comicId = matches[0].id;
          await tx
            .insert(schema.libraryMemberships)
            .values({ userId, targetType: "comic", targetId: comicId })
            .onConflictDoNothing();
          for (const source of input.externalSources)
            await tx
              .insert(schema.comicExternalSources)
              .values({ ...source, id: randomUUID(), comicId })
              .onConflictDoNothing();
          return { id: comicId, deduplicated: true };
        }
      }
      const issueSortKey = issueNumber
        ? parseComicNumber(issueNumber).sortKey
        : null;
      const slugBase =
        input.title
          .normalize("NFKD")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "comic";
      const slug = `${slugBase}-${id}`;
      await tx.insert(schema.comics).values({
        id,
        slug,
        title: input.title,
        sortTitle: input.title,
        providerEvidence: candidate
          ? {
              manual: [],
              sources: { [candidate.provider]: candidate },
              selected: {
                ...(input.description
                  ? { description: candidate.provider }
                  : {}),
                ...(input.publisher ? { publisher: candidate.provider } : {}),
                ...(input.language ? { language: candidate.provider } : {}),
                ...(candidate.number ? { title: candidate.provider } : {}),
                ...(input.releaseDate
                  ? { publicationDate: candidate.provider }
                  : {}),
              },
            }
          : undefined,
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
      if (candidate) await attachEvidence(tx, id, seriesId, candidate);
      if (input.tags.length) {
        await tx
          .insert(schema.comicMetadataTags)
          .values(
            input.tags.map((tag) => ({
              comicId: id,
              tagType: tag.type,
              name: tag.name,
              provenance: "user",
            })),
          )
          .onConflictDoNothing();
      }
      for (const title of new Set(
        input.storyArcs.map((value) => value.trim()).filter(Boolean),
      )) {
        const existingArc = await tx
          .select({ id: schema.comicStoryArcs.id })
          .from(schema.comicStoryArcs)
          .where(
            sql`lower(trim(${schema.comicStoryArcs.title})) = ${title.toLocaleLowerCase("en")}`,
          )
          .limit(1);
        const storyArcId = existingArc[0]?.id ?? randomUUID();
        if (!existingArc[0]) {
          const arcSlugBase =
            title
              .normalize("NFKD")
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "") || "story-arc";
          await tx.insert(schema.comicStoryArcs).values({
            id: storyArcId,
            slug: `${arcSlugBase}-${storyArcId.slice(0, 8)}`,
            title,
          });
        }
        await tx
          .insert(schema.comicStoryArcMembers)
          .values({ storyArcId, comicId: id, sortOrder: 0 })
          .onConflictDoNothing();
      }
      if (input.externalSources.length) {
        await tx
          .insert(schema.comicExternalSources)
          .values(
            input.externalSources.map((source) => ({
              id: randomUUID(),
              comicId: id,
              provider: source.provider,
              externalId: source.externalId ?? null,
              url: source.url,
              language: source.language ?? null,
              translationGroup: source.translationGroup ?? null,
            })),
          )
          .onConflictDoNothing();
      }
      await tx
        .insert(schema.libraryMemberships)
        .values({ userId, targetType: "comic", targetId: id })
        .onConflictDoNothing();
      return { id, slug, deduplicated: false };
    });
    await this.refreshSearch(result.id);
    return result;
  }

  async refreshSearch(id: string) {
    const comic = await this.db.query.comics.findFirst({
      where: eq(schema.comics.id, id),
    });
    if (comic) {
      const tags = await this.db
        .select({ name: schema.comicMetadataTags.name })
        .from(schema.comicMetadataTags)
        .where(eq(schema.comicMetadataTags.comicId, comic.id));
      await this.search?.upsert({
        entityType: "comic",
        entityId: comic.id,
        title: comic.title,
        body: [
          comic.description,
          comic.issueNumberText,
          comic.publisher,
          ...Object.values(comic.providerEvidence?.sources ?? {}).flatMap(
            (source) => [
              source.series,
              ...source.aliases,
              ...source.credits.map((c) => c.name),
              ...source.genres,
              ...source.arcs,
            ],
          ),
          ...tags.map((tag) => tag.name),
        ]
          .filter(Boolean)
          .join(" "),
      });
    }
  }

  async listAllComicIds(): Promise<string[]> {
    const rows = await this.db
      .select({ id: schema.comics.id })
      .from(schema.comics)
      .orderBy(asc(schema.comics.id));
    return rows.map((row) => row.id);
  }

  async getPdfFile(userId: string, comicId: string, representationId: string) {
    const rows = await this.db
      .select({ representation: schema.representations, file: schema.files })
      .from(schema.comics)
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .innerJoin(
        schema.creativeWorkExpressions,
        and(
          eq(schema.creativeWorkExpressions.workType, "comic"),
          eq(schema.creativeWorkExpressions.workId, schema.comics.id),
        ),
      )
      .innerJoin(
        schema.creativeWorkManifestations,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .innerJoin(
        schema.representations,
        eq(
          schema.representations.manifestationId,
          schema.creativeWorkManifestations.id,
        ),
      )
      .innerJoin(
        schema.representationFiles,
        eq(
          schema.representationFiles.representationId,
          schema.representations.id,
        ),
      )
      .innerJoin(
        schema.files,
        eq(schema.files.id, schema.representationFiles.fileId),
      )
      .where(
        and(
          eq(schema.comics.id, comicId),
          eq(schema.representations.id, representationId),
          eq(schema.representations.status, "active"),
          eq(schema.representations.format, "pdf"),
        ),
      )
      .orderBy(asc(schema.representationFiles.sortOrder))
      .limit(1);
    const source = rows[0];
    if (!source || source.file.missingAt)
      throw new NotFoundError("Comic PDF representation not found");
    return source.file;
  }

  async listSeriesForUser(userId: string, query: ComicSeriesListQuery) {
    const isFollowing = sql<boolean>`EXISTS (
      SELECT 1 FROM user_release_tracks urt
      WHERE urt.user_id = ${userId}
        AND urt.subject_type = 'comic_series'
        AND urt.subject_id = ${schema.comicSeries.id}::text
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
        .select({
          total: sql<number>`count(distinct ${schema.comicSeries.id})::int`,
        })
        .from(schema.comicSeries)
        .innerJoin(
          schema.comics,
          eq(schema.comics.seriesId, schema.comicSeries.id),
        )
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
        .innerJoin(
          schema.comics,
          eq(schema.comics.seriesId, schema.comicSeries.id),
        )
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
      items: rows.map(
        ({ series, visibleComicCount, isFollowing }): ComicSeriesListItem => ({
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
        }),
      ),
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
        .select({
          total: sql<number>`count(distinct ${schema.comicStoryArcs.id})::int`,
        })
        .from(schema.comicStoryArcs)
        .innerJoin(
          schema.comicStoryArcMembers,
          eq(schema.comicStoryArcMembers.storyArcId, schema.comicStoryArcs.id),
        )
        .innerJoin(
          schema.comics,
          eq(schema.comics.id, schema.comicStoryArcMembers.comicId),
        )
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
          arc: schema.comicStoryArcs,
          memberCount: sql<number>`count(distinct ${schema.comicStoryArcMembers.comicId})::int`,
        })
        .from(schema.comicStoryArcs)
        .innerJoin(
          schema.comicStoryArcMembers,
          eq(schema.comicStoryArcMembers.storyArcId, schema.comicStoryArcs.id),
        )
        .innerJoin(
          schema.comics,
          eq(schema.comics.id, schema.comicStoryArcMembers.comicId),
        )
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.targetId, schema.comics.id),
            eq(schema.libraryMemberships.targetType, "comic"),
            eq(schema.libraryMemberships.userId, userId),
          ),
        )
        .where(where)
        .groupBy(schema.comicStoryArcs.id)
        .orderBy(
          asc(schema.comicStoryArcs.title),
          asc(schema.comicStoryArcs.id),
        )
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
      page: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async getStoryArcForUser(
    userId: string,
    ref: string,
    query: Pick<ComicListQuery, "page" | "limit">,
  ): Promise<ComicStoryArcDetail> {
    const rows = await this.db
      .select({ arc: schema.comicStoryArcs })
      .from(schema.comicStoryArcs)
      .innerJoin(
        schema.comicStoryArcMembers,
        eq(schema.comicStoryArcMembers.storyArcId, schema.comicStoryArcs.id),
      )
      .innerJoin(
        schema.comics,
        eq(schema.comics.id, schema.comicStoryArcMembers.comicId),
      )
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .where(
        or(
          eq(schema.comicStoryArcs.id, ref),
          eq(schema.comicStoryArcs.slug, ref),
        ),
      )
      .limit(1);
    const arc = rows[0]?.arc;
    if (!arc) throw new NotFoundError("Comic story arc not found");
    const listing = await this.listForUser(userId, {
      ...query,
      readingStatus: "all",
      storyArcId: arc.id,
    });
    return {
      id: arc.id,
      slug: arc.slug,
      title: arc.title,
      description: arc.description,
      memberCount: listing.total,
      comics: listing.items,
      page: {
        page: listing.page,
        limit: listing.limit,
        total: listing.total,
        totalPages: listing.totalPages,
      },
    };
  }

  async followSeries(userId: string, seriesId: string): Promise<void> {
    const visible = await this.db
      .select({ id: schema.comicSeries.id })
      .from(schema.comicSeries)
      .innerJoin(
        schema.comics,
        eq(schema.comics.seriesId, schema.comicSeries.id),
      )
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
      .insert(schema.userReleaseTracks)
      .values({
        id: randomUUID(),
        userId,
        subjectType: "comic_series",
        subjectId: seriesId,
      })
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
      .innerJoin(
        schema.comics,
        eq(schema.comics.seriesId, schema.comicSeries.id),
      )
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .where(
        or(
          sql`${schema.comicSeries.id}::text = ${ref}`,
          eq(schema.comicSeries.slug, ref),
        ),
      )
      .limit(1);
    const found = rows[0]?.series;
    if (!found) throw new NotFoundError("Comic series not found");

    const [listed, follows, readingSummary] = await Promise.all([
      this.listForUser(userId, {
        seriesId: found.id,
        readingStatus: "all",
        ...query,
      }),
      this.db
        .select({ seriesId: schema.userReleaseTracks.subjectId })
        .from(schema.userReleaseTracks)
        .where(
          and(
            eq(schema.userReleaseTracks.userId, userId),
            eq(schema.userReleaseTracks.subjectType, "comic_series"),
            eq(schema.userReleaseTracks.subjectId, found.id),
          ),
        )
        .limit(1),
      this.db
        .select({
          total: sql<number>`count(*)::int`,
          completed: sql<number>`count(*) filter (where ${comicCompleted(userId, sql`${schema.comics.id}`)})::int`,
        })
        .from(schema.comics)
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.targetType, "comic"),
            eq(schema.libraryMemberships.targetId, schema.comics.id),
            eq(schema.libraryMemberships.userId, userId),
          ),
        )
        .where(eq(schema.comics.seriesId, found.id)),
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
      readingSummary: {
        completedPublications: readingSummary[0]?.completed ?? 0,
        totalPublications: readingSummary[0]?.total ?? 0,
        complete:
          (readingSummary[0]?.total ?? 0) > 0 &&
          readingSummary[0]?.completed === readingSummary[0]?.total,
      },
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
      .delete(schema.userReleaseTracks)
      .where(
        and(
          eq(schema.userReleaseTracks.userId, userId),
          eq(schema.userReleaseTracks.subjectType, "comic_series"),
          eq(schema.userReleaseTracks.subjectId, seriesId),
        ),
      );
  }

  async listMissingIssuesForUser(
    userId: string,
    seriesRef: string,
  ): Promise<ComicMissingIssue[]> {
    const series = await this.visibleSeries(userId, seriesRef);
    const rows = await this.db
      .select({
        missing: schema.comicMissingIssues,
        comic: schema.comics,
        hasAccess: sql<boolean>`EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'comic' AND lm.target_id = ${schema.comics.id})`,
        hasDigital: sql<boolean>`EXISTS (
          SELECT 1 FROM library_memberships lm
          JOIN creative_work_expressions e ON e.work_type='comic' AND e.work_id=lm.target_id
          JOIN creative_work_manifestations m ON m.expression_id=e.id
          JOIN representations r ON r.manifestation_id=m.id AND r.status='active' AND r.removed_at IS NULL AND r.unavailable_at IS NULL
          JOIN representation_files rf ON rf.representation_id=r.id
          JOIN files f ON f.id=rf.file_id AND f.missing_at IS NULL
          WHERE lm.user_id=${userId} AND lm.target_type='comic' AND lm.target_id=${schema.comics.id})`,
        hasPhysical: sql<boolean>`EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = ${userId} AND ph.work_type = 'comic' AND ph.work_id = ${schema.comics.id})`,
      })
      .from(schema.comicMissingIssues)
      .leftJoin(
        schema.comics,
        and(
          eq(schema.comics.seriesId, schema.comicMissingIssues.seriesId),
          eq(
            schema.comics.issueSortKey,
            schema.comicMissingIssues.issueSortKey,
          ),
        ),
      )
      .where(eq(schema.comicMissingIssues.seriesId, series.id))
      .orderBy(asc(schema.comicMissingIssues.issueSortKey));
    return rows.map(
      ({ missing, comic, hasAccess, hasDigital, hasPhysical }) => ({
        id: missing.id,
        seriesId: missing.seriesId,
        issueNumberText: missing.issueNumberText,
        publicationKind: missing.publicationKind,
        releaseDate: missing.releaseDate,
        source: missing.source,
        createdAt: missing.createdAt.toISOString(),
        comic:
          comic && (hasAccess || hasPhysical)
            ? { id: comic.id, slug: comic.slug, title: comic.title }
            : null,
        ownershipGap: comic ? !hasDigital && !hasPhysical : null,
      }),
    );
  }

  async listInferredGapsForUser(
    userId: string,
    seriesRef: string,
  ): Promise<ComicInferredGap[]> {
    const series = await this.visibleSeries(userId, seriesRef);
    const result = await this.db.execute(sql`
      WITH issue_numbers AS (
        SELECT DISTINCT c.issue_number_text::integer AS n
        FROM comics c
        INNER JOIN library_memberships lm
          ON lm.target_type = 'comic' AND lm.target_id = c.id AND lm.user_id = ${userId}
        WHERE c.series_id = ${series.id}
          AND c.publication_kind = 'issue'
          AND c.issue_number_text ~ '^[0-9]{1,6}$'
      ), bounds AS (
        SELECT min(n) AS first_number, max(n) AS last_number FROM issue_numbers
      )
      SELECT gaps.issue_number
      FROM bounds
      CROSS JOIN LATERAL generate_series(first_number + 1, last_number - 1) AS gaps(issue_number)
      WHERE first_number IS NOT NULL
        AND last_number - first_number <= 10000
        AND NOT EXISTS (SELECT 1 FROM issue_numbers observed WHERE observed.n = gaps.issue_number)
      ORDER BY gaps.issue_number
      LIMIT 500
    `);
    return result.rows.map((row) => ({
      issueNumber: Number(row.issue_number),
      kind: "inferred" as const,
    }));
  }

  async addMissingIssueForUser(
    userId: string,
    seriesRef: string,
    input: ComicMissingIssueCreateInput,
  ): Promise<ComicMissingIssue> {
    const series = await this.visibleSeries(userId, seriesRef);
    const numberText = input.issueNumberText.trim();
    const sortKey = parseComicNumber(numberText).sortKey;
    const existing = await this.db.query.comicMissingIssues.findFirst({
      where: and(
        eq(schema.comicMissingIssues.seriesId, series.id),
        eq(schema.comicMissingIssues.issueSortKey, sortKey),
      ),
    });
    if (existing)
      throw new ConflictError(
        "A confirmed publication already exists for this series position",
      );
    const [row] = await this.db
      .insert(schema.comicMissingIssues)
      .values({
        id: randomUUID(),
        seriesId: series.id,
        issueNumberText: numberText,
        issueSortKey: sortKey,
        publicationKind: input.publicationKind,
        releaseDate: input.releaseDate ?? null,
        source: input.source,
      })
      .returning();
    if (!row) throw new Error("Failed to create missing issue");
    return {
      id: row.id,
      seriesId: row.seriesId,
      issueNumberText: row.issueNumberText,
      publicationKind: row.publicationKind,
      releaseDate: row.releaseDate,
      source: row.source,
      createdAt: row.createdAt.toISOString(),
      comic: null,
      ownershipGap: null,
    };
  }

  async removeMissingIssueForUser(
    userId: string,
    seriesRef: string,
    missingIssueId: string,
  ): Promise<void> {
    const series = await this.visibleSeries(userId, seriesRef);
    await this.db
      .delete(schema.comicMissingIssues)
      .where(
        and(
          eq(schema.comicMissingIssues.id, missingIssueId),
          eq(schema.comicMissingIssues.seriesId, series.id),
        ),
      );
  }

  async listCollectionEntriesForUser(
    userId: string,
    collectionRef: string,
  ): Promise<ComicCollectionEntry[]> {
    const collection = await this.getForUser(userId, collectionRef);
    if (!collection.isCollectedEdition)
      throw new NotFoundError("Collected edition not found");
    const rows = await this.db
      .select({ entry: schema.comicCollectionEntries, comic: schema.comics })
      .from(schema.comicCollectionEntries)
      .leftJoin(
        schema.comics,
        and(
          eq(schema.comics.id, schema.comicCollectionEntries.collectedComicId),
          sql`EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'comic' AND lm.target_id = ${schema.comics.id})`,
        ),
      )
      .where(eq(schema.comicCollectionEntries.collectionComicId, collection.id))
      .orderBy(
        asc(schema.comicCollectionEntries.sortOrder),
        asc(schema.comicCollectionEntries.id),
      );
    const unresolvedEntries = rows.filter(
      ({ entry, comic }) =>
        !comic &&
        !entry.collectedComicId &&
        entry.seriesTitle &&
        entry.issueNumberText,
    );
    const unresolvedMatches = unresolvedEntries.length
      ? await this.db
          .select({
            entryId: schema.comicCollectionEntries.id,
            comicId: schema.comics.id,
          })
          .from(schema.comicCollectionEntries)
          .innerJoin(
            schema.comicSeries,
            sql`lower(trim(${schema.comicSeries.title})) = lower(trim(${schema.comicCollectionEntries.seriesTitle}))`,
          )
          .innerJoin(
            schema.comics,
            and(
              eq(schema.comics.seriesId, schema.comicSeries.id),
              eq(
                schema.comics.issueNumberText,
                schema.comicCollectionEntries.issueNumberText,
              ),
            ),
          )
          .innerJoin(
            schema.libraryMemberships,
            and(
              eq(schema.libraryMemberships.targetType, "comic"),
              eq(schema.libraryMemberships.targetId, schema.comics.id),
              eq(schema.libraryMemberships.userId, userId),
            ),
          )
          .where(
            inArray(
              schema.comicCollectionEntries.id,
              unresolvedEntries.map(({ entry }) => entry.id),
            ),
          )
      : [];
    const entryComicIds = new Map(
      rows.map(({ entry, comic }) => [
        entry.id,
        comic?.id ??
          unresolvedMatches.find((match) => match.entryId === entry.id)
            ?.comicId ??
          null,
      ]),
    );
    const comicIds = [
      ...new Set([
        ...rows.flatMap(({ comic }) => (comic ? [comic.id] : [])),
        ...unresolvedMatches.map((match) => match.comicId),
        collection.id,
      ]),
    ];
    const records = await this.db
      .select({
        workId: schema.workConsumptionRecords.workId,
        status: schema.workConsumptionRecords.status,
      })
      .from(schema.workConsumptionRecords)
      .where(
        and(
          eq(schema.workConsumptionRecords.userId, userId),
          eq(schema.workConsumptionRecords.workType, "comic"),
          inArray(schema.workConsumptionRecords.workId, comicIds),
        ),
      );
    const finished = new Set(
      records
        .filter((record) => record.status === "completed")
        .map((record) => record.workId),
    );
    const collectionRead = finished.has(collection.id);
    return rows.map(({ entry, comic }) => {
      const resolvedId = entryComicIds.get(entry.id) ?? null;
      const constituentRead = resolvedId !== null && finished.has(resolvedId);
      const coverage = deriveComicCollectionCoverage({
        resolved: resolvedId !== null,
        coverageType: entry.coverageType as "full" | "partial" | "excerpt",
        constituentFinished: constituentRead,
        collectionFinished: collectionRead,
      });
      return {
        id: entry.id,
        collectedComicId: entry.collectedComicId,
        comic: comic
          ? {
              id: comic.id,
              slug: comic.slug,
              title: comic.title,
              issueNumberText: comic.issueNumberText,
            }
          : null,
        seriesTitle: entry.seriesTitle,
        issueNumberText: entry.issueNumberText,
        coverageType: entry.coverageType as "full" | "partial" | "excerpt",
        pageStart: entry.pageStart,
        pageEnd: entry.pageEnd,
        notes: entry.notes,
        sortOrder: entry.sortOrder,
        ...coverage,
      };
    });
  }

  async addCollectionEntryForUser(
    userId: string,
    collectionRef: string,
    input: ComicCollectionEntryCreateInput,
  ): Promise<ComicCollectionEntry> {
    const collection = await this.getForUser(userId, collectionRef);
    if (!collection.isCollectedEdition)
      throw new NotFoundError("Collected edition not found");
    let collectedComic = null;
    if (input.collectedComicId) {
      collectedComic = await this.getForUser(userId, input.collectedComicId);
      if (collectedComic.id === collection.id)
        throw new ConflictError("A collected edition cannot collect itself");
    }
    const [entry] = await this.db
      .insert(schema.comicCollectionEntries)
      .values({
        id: randomUUID(),
        collectionComicId: collection.id,
        collectedComicId: collectedComic?.id ?? null,
        seriesTitle: input.seriesTitle ?? null,
        issueNumberText: input.issueNumberText ?? null,
        coverageType: input.coverageType,
        pageStart: input.pageStart ?? null,
        pageEnd: input.pageEnd ?? null,
        notes: input.notes ?? null,
        sortOrder: input.sortOrder,
      })
      .returning();
    if (!entry) throw new Error("Failed to create collected-edition entry");
    return {
      id: entry.id,
      collectedComicId: collectedComic?.id ?? null,
      comic: collectedComic
        ? {
            id: collectedComic.id,
            slug: collectedComic.slug,
            title: collectedComic.title,
            issueNumberText: collectedComic.issueNumberText,
          }
        : null,
      seriesTitle: entry.seriesTitle,
      issueNumberText: entry.issueNumberText,
      coverageType: entry.coverageType as "full" | "partial" | "excerpt",
      pageStart: entry.pageStart,
      pageEnd: entry.pageEnd,
      notes: entry.notes,
      sortOrder: entry.sortOrder,
      ...deriveComicCollectionCoverage({
        resolved: collectedComic !== null,
        coverageType: entry.coverageType as "full" | "partial" | "excerpt",
        constituentFinished: false,
        collectionFinished: false,
      }),
    };
  }

  async removeCollectionEntryForUser(
    userId: string,
    collectionRef: string,
    entryId: string,
  ): Promise<void> {
    const collection = await this.getForUser(userId, collectionRef);
    if (!collection.isCollectedEdition)
      throw new NotFoundError("Collected edition not found");
    await this.db
      .delete(schema.comicCollectionEntries)
      .where(
        and(
          eq(schema.comicCollectionEntries.id, entryId),
          eq(schema.comicCollectionEntries.collectionComicId, collection.id),
        ),
      );
  }

  async visibleSeries(userId: string, ref: string) {
    const [row] = await this.db
      .select({ series: schema.comicSeries })
      .from(schema.comicSeries)
      .innerJoin(
        schema.comics,
        eq(schema.comics.seriesId, schema.comicSeries.id),
      )
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .where(
        or(
          sql`${schema.comicSeries.id}::text = ${ref}`,
          eq(schema.comicSeries.slug, ref),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundError("Comic series not found");
    return row.series;
  }

  async listForUser(
    userId: string,
    query: ComicListQuery,
    selection?: { view: string; id?: string },
  ): Promise<{
    items: ComicListItem[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }> {
    const isRead = comicCompleted(userId, sql`${schema.comics.id}`);
    const scope = selection?.view;
    const work = schema.comics.id;
    const lastRead = sql`(select max(rp.updated_at) from representation_progress rp
      join representations active on active.id=rp.representation_id and active.status='active' and active.unavailable_at is null
      where rp.user_id=${userId} and rp.work_type='comic' and rp.work_id=${work} and rp.completed_at is null)`;
    const shelfPosition = sql`(select si.sort_order from shelf_items si join shelves sh on sh.id=si.shelf_id
      where sh.owner_user_id=${userId} and si.shelf_id=${selection?.id} and si.subject_type='comic' and si.subject_id=${work})`;
    const orderPosition = sql`(select min(e.position) from media_orders o
      join media_order_revisions rev on rev.order_id=o.id and rev.revision_number=o.current_revision_number
      join media_order_revision_entries e on e.revision_id=rev.id and e.resolution='resolved'
      where o.id=${selection?.id} and o.owner_user_id=${userId} and o.archived_at is null and e.resolved_subject_type='comic' and e.resolved_subject_id=${work})`;
    const sorting = (() => {
      switch (scope) {
        case "recent":
          return desc(schema.libraryMemberships.addedAt);
        case "continue":
          return desc(lastRead);
        case "shelf":
          return asc(shelfPosition);
        case "order":
          return asc(orderPosition);
        case "run":
          return asc(sql`coalesce(${schema.comics.issueSortKey}, '9|')`);
        default:
          return query.seriesId
            ? asc(sql`coalesce(${schema.comics.issueSortKey}, '9|')`)
            : asc(schema.comics.sortTitle);
      }
    })();
    const filters = [
      scope === "collections"
        ? eq(schema.comics.isCollectedEdition, true)
        : undefined,
      scope === "standalone"
        ? sql`${schema.comics.seriesId} is null and ${schema.comics.publicationKind}='graphic_novel'`
        : undefined,
      scope === "issues"
        ? sql`${schema.comics.publicationKind} in ('issue','chapter','special','annual','one_shot')`
        : undefined,
      scope === "continue"
        ? sql`${lastRead} is not null and not ${isRead}`
        : undefined,
      scope === "shelf" ? sql`${shelfPosition} is not null` : undefined,
      scope === "order" ? sql`${orderPosition} is not null` : undefined,
      eq(schema.libraryMemberships.userId, userId),
      eq(schema.libraryMemberships.targetType, "comic"),
      ...(query.seriesId ? [eq(schema.comics.seriesId, query.seriesId)] : []),
      ...(query.storyArcId
        ? [
            sql`EXISTS (SELECT 1 FROM comic_story_arc_members am WHERE am.comic_id = ${schema.comics.id} AND am.story_arc_id = ${query.storyArcId})`,
          ]
        : []),
      ...(query.publicationKind
        ? [eq(schema.comics.publicationKind, query.publicationKind)]
        : []),
      ...(query.readingStatus === "read" ? [isRead] : []),
      ...(query.readingStatus === "unread" ? [sql`NOT ${isRead}`] : []),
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
          progressUpdatedAt: lastRead,
          correctedCoverId: sql<string | null>`(
            SELECT r.id FROM creative_work_expressions e
            JOIN creative_work_manifestations m ON m.expression_id=e.id
            JOIN representations r ON r.manifestation_id=m.id
            JOIN comic_representation_details d ON d.representation_id=r.id
            WHERE e.work_type='comic' AND e.work_id=${schema.comics.id}
              AND r.status='active' AND r.removed_at is null AND r.unavailable_at is null
              AND (d.manual_cover_page_index is not null OR d.page_layout is not null)
            ORDER BY d.manual_cover_page_index nulls last,r.created_at LIMIT 1)`,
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
        .leftJoin(
          schema.comicSeries,
          eq(schema.comicSeries.id, schema.comics.seriesId),
        )
        .where(where)
        .orderBy(
          ...(scope === "run" || (!scope && query.seriesId)
            ? [
                asc(
                  sql`coalesce(${schema.comics.manualOrderIndex}, 2147483647)`,
                ),
              ]
            : []),
          sorting,
          asc(schema.comics.id),
        )
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
    ]);

    const states = await comicReadingStates(
      this.db,
      userId,
      rows.map((row) => row.comic.id),
    );
    const total = totalRow[0]?.total ?? 0;
    return {
      items: rows.map(
        ({
          comic,
          seriesId,
          seriesSlug,
          seriesTitle,
          addedAt,
          progressUpdatedAt,
          representationCount,
          correctedCoverId,
        }) => ({
          id: comic.id,
          slug: comic.slug,
          title: comic.title,
          sortTitle: comic.sortTitle,
          publicationKind: comic.publicationKind,
          issueNumberText: comic.issueNumberText,
          readingState: states.get(comic.id),
          coverFileId: comic.coverFileId,
          correctedCoverId,
          series:
            seriesId && seriesSlug && seriesTitle
              ? { id: seriesId, slug: seriesSlug, title: seriesTitle }
              : null,
          representationCount,
          addedAt: addedAt.toISOString(),
          progressUpdatedAt: progressUpdatedAt
            ? new Date(String(progressUpdatedAt)).toISOString()
            : null,
        }),
      ),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  async getForUser(userId: string, ref: string): Promise<ComicDetail> {
    const row = await this.db
      .select({
        comic: schema.comics,
        series: schema.comicSeries,
        addedAt: schema.libraryMemberships.addedAt,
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
      .leftJoin(
        schema.comicSeries,
        eq(schema.comicSeries.id, schema.comics.seriesId),
      )
      .where(or(eq(schema.comics.id, ref), eq(schema.comics.slug, ref)))
      .limit(1);
    const found = row[0];
    if (!found) throw new NotFoundError("Comic not found");

    const [reps, externalSources, creators, genreRows] = await Promise.all([
      this.db
        .select({
          id: schema.representations.id,
          format: schema.representations.format,
          status: schema.representations.status,
          pageCount: schema.comicRepresentationDetails.pageCount,
          equivalentId: sql<
            string | null
          >`coalesce(${schema.comicRepresentationDetails.archive}->>'source',${schema.comicRepresentationDetails.archive}->>'converted')`,
          corrected: sql<boolean>`${schema.comicRepresentationDetails.layout} is not null`,
          manualCoverPageIndex:
            schema.comicRepresentationDetails.manualCoverPageIndex,
          fileCount: sql<number>`count(${schema.representationFiles.fileId})::int`,
        })
        .from(schema.creativeWorkExpressions)
        .innerJoin(
          schema.creativeWorkManifestations,
          eq(
            schema.creativeWorkManifestations.expressionId,
            schema.creativeWorkExpressions.id,
          ),
        )
        .innerJoin(
          schema.representations,
          eq(
            schema.representations.manifestationId,
            schema.creativeWorkManifestations.id,
          ),
        )
        .leftJoin(
          schema.comicRepresentationDetails,
          eq(
            schema.comicRepresentationDetails.representationId,
            schema.representations.id,
          ),
        )
        .leftJoin(
          schema.representationFiles,
          eq(
            schema.representationFiles.representationId,
            schema.representations.id,
          ),
        )
        .where(
          and(
            eq(schema.creativeWorkExpressions.workType, "comic"),
            eq(schema.creativeWorkExpressions.workId, found.comic.id),
          ),
        )
        .groupBy(
          schema.representations.id,
          schema.comicRepresentationDetails.pageCount,
          schema.comicRepresentationDetails.manualCoverPageIndex,
          schema.comicRepresentationDetails.representationId,
        )
        .orderBy(asc(schema.representations.createdAt)),
      this.db
        .select()
        .from(schema.comicExternalSources)
        .where(eq(schema.comicExternalSources.comicId, found.comic.id))
        .orderBy(
          asc(schema.comicExternalSources.provider),
          asc(schema.comicExternalSources.id),
        ),
      this.db
        .select({
          peopleId: schema.people.id,
          slug: schema.people.slug,
          name: schema.people.name,
          role: schema.personCredits.role,
          sortOrder: schema.personCredits.sortOrder,
        })
        .from(schema.personCredits)
        .innerJoin(
          schema.people,
          eq(schema.people.id, schema.personCredits.peopleId),
        )
        .where(
          and(
            eq(schema.personCredits.targetType, "comic"),
            eq(schema.personCredits.targetId, found.comic.id),
          ),
        )
        .orderBy(
          asc(schema.personCredits.sortOrder),
          asc(schema.personCredits.id),
        ),
      this.db
        .select({ name: schema.comicGenres.name })
        .from(schema.comicGenres)
        .where(eq(schema.comicGenres.comicId, found.comic.id))
        .orderBy(asc(schema.comicGenres.name)),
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
      series: found.series
        ? {
            id: found.series.id,
            slug: found.series.slug,
            title: found.series.title,
          }
        : null,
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
      effectiveReadingDirection:
        comic.readingDirection === "ltr" || comic.readingDirection === "rtl"
          ? comic.readingDirection
          : found.series?.defaultReadingDirection === "rtl"
            ? "rtl"
            : "ltr",
      genres: genreRows.map((g) => g.name),
      isCollectedEdition: comic.isCollectedEdition,
      correctedCoverId:
        reps.find(
          (r) => r.status === "active" && r.manualCoverPageIndex != null,
        )?.id ?? reps.find((r) => r.status === "active" && r.corrected)?.id,
      readingState: (await comicReadingStates(this.db, userId, [comic.id])).get(
        comic.id,
      ),
      hasComicInfo: comic.comicInfoJson !== null,
      representations: reps,
      externalSources,
      creators: creators.map(({ peopleId, slug, name, role }) => ({
        peopleId,
        slug,
        name,
        role,
      })),
    };
  }

  async getNextForUser(
    userId: string,
    ref: string,
  ): Promise<ComicListItem | null> {
    const current = await this.getForUser(userId, ref);
    if (!current.series) return null;
    const currentRow = await this.db.query.comics.findFirst({
      where: eq(schema.comics.id, current.id),
    });
    if (!currentRow) return null;
    const [next] = await this.db
      .select({ comic: schema.comics, membership: schema.libraryMemberships })
      .from(schema.comics)
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .where(
        and(
          eq(schema.comics.seriesId, current.series.id),
          sql`NOT ${comicCompleted(userId, sql`${schema.comics.id}`)}`,
          sql`(${schema.comics.issueSortKey}, ${schema.comics.id}) > (${currentRow.issueSortKey}, ${currentRow.id})`,
        ),
      )
      .orderBy(asc(schema.comics.issueSortKey), asc(schema.comics.id))
      .limit(1);
    if (!next) return null;
    const detail = await this.getForUser(userId, next.comic.id);
    return {
      id: detail.id,
      slug: detail.slug,
      title: detail.title,
      sortTitle: detail.sortTitle,
      publicationKind: detail.publicationKind,
      issueNumberText: detail.issueNumberText,
      coverFileId: detail.coverFileId,
      correctedCoverId: detail.correctedCoverId,
      series: detail.series,
      representationCount: detail.representationCount,
      addedAt: detail.addedAt,
      readingState: detail.readingState,
    };
  }

  async listComicsByIdsForUser(
    userId: string,
    comicIds: string[],
  ): Promise<ComicListItem[]> {
    const uniqueIds = [...new Set(comicIds)];
    if (!uniqueIds.length) return [];
    const details = await Promise.all(
      uniqueIds.map((id) => this.getForUser(userId, id).catch(() => null)),
    );
    return details
      .filter((detail): detail is ComicDetail => detail !== null)
      .map((detail) => ({
        id: detail.id,
        slug: detail.slug,
        title: detail.title,
        sortTitle: detail.sortTitle,
        publicationKind: detail.publicationKind,
        issueNumberText: detail.issueNumberText,
        coverFileId: detail.coverFileId,
        correctedCoverId: detail.correctedCoverId,
        series: detail.series,
        representationCount: detail.representationCount,
        addedAt: detail.addedAt,
        readingState: detail.readingState,
      }));
  }

  async visibleComicIds(
    userId: string,
    comicIds: string[],
  ): Promise<Set<string>> {
    if (comicIds.length === 0) return new Set();
    const [memberships, holdings] = await Promise.all([
      this.db
        .select({ id: schema.comics.id })
        .from(schema.comics)
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.targetType, "comic"),
            eq(schema.libraryMemberships.targetId, schema.comics.id),
            eq(schema.libraryMemberships.userId, userId),
          ),
        )
        .where(inArray(schema.comics.id, comicIds)),
      this.db
        .select({ id: schema.physicalHoldings.workId })
        .from(schema.physicalHoldings)
        .where(
          and(
            eq(schema.physicalHoldings.userId, userId),
            eq(schema.physicalHoldings.workType, "comic"),
            inArray(schema.physicalHoldings.workId, comicIds),
          ),
        ),
    ]);
    return new Set([
      ...memberships.map((row) => row.id),
      ...holdings.map((row) => row.id),
    ]);
  }

  async listShelfSummariesForUser(userId: string, comicIds: string[]) {
    const accessibleIds = await this.visibleComicIds(userId, comicIds);
    if (!accessibleIds.size) return [];
    const ids = [...accessibleIds];
    const [rows, creatorRows] = await Promise.all([
      this.db
        .select({
          id: schema.comics.id,
          title: schema.comics.title,
          slug: schema.comics.slug,
          coverFileId: schema.comics.coverFileId,
        })
        .from(schema.comics)
        .where(inArray(schema.comics.id, ids)),
      this.db
        .select({
          targetId: schema.personCredits.targetId,
          name: schema.people.name,
        })
        .from(schema.personCredits)
        .innerJoin(
          schema.people,
          eq(schema.personCredits.peopleId, schema.people.id),
        )
        .where(
          and(
            eq(schema.personCredits.targetType, "comic"),
            inArray(schema.personCredits.targetId, ids),
          ),
        ),
    ]);
    const creatorsByComic = new Map<string, string[]>();
    for (const row of creatorRows) {
      const list = creatorsByComic.get(row.targetId) ?? [];
      if (!list.includes(row.name)) list.push(row.name);
      creatorsByComic.set(row.targetId, list);
    }
    return rows.map((row) => ({
      subjectType: "comic",
      subjectId: row.id,
      title: row.title,
      slug: row.slug,
      coverFileId: row.coverFileId,
      creatorNames: creatorsByComic.get(row.id) ?? [],
      href: `/comics/${row.slug}`,
    }));
  }
}
