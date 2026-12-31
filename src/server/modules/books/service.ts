import { eq, and, inArray, asc, isNull, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ConflictError,
  NotFoundError,
  ForbiddenError,
} from "../../../shared/errors.js";
import {
  inferFormatFromPath,
  titleFromPath,
  type RepresentationFormat,
} from "../../../shared/subject.js";
import type { RepresentationService } from "../representations/service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { FileService } from "../files/service.js";
import type { MetadataService } from "../metadata/service.js";
import type { MetadataPolicyService } from "../metadata/policy.js";
import type { MetadataProvenanceService } from "../metadata/provenance.js";
import type { CustomFieldService } from "../metadata/custom-fields.js";
import type { UserStateService } from "../user-state/service.js";
import type { RelationshipService } from "../relationships/service.js";
import type { PostgresSearchIndex } from "../search/index.js";
import type { PeopleService } from "../people/service.js";
import type {
  PhysicalHoldingService,
  PhysicalHoldingPublic,
} from "./physical-holdings.js";
import type { JobService } from "../jobs/service.js";
import type { ReadingProgressService } from "../reading-progress/service.js";
import type { ReadingHistoryService } from "../reading-history/service.js";
import type { ReadingJournalService } from "../reading-journal/service.js";
import {
  readingLocatorFromPosition,
  type ReadingPositionAnchor,
} from "../../../shared/reading-position.js";
import type { ReadingStatus } from "../../../shared/reading-history.js";
import { JOB_TYPES } from "../jobs/types.js";
import type {
  BookListQuery,
  BookListItem,
  BookDetail,
  BookJournalSummary,
  BookReadingStateDetail,
  BookSeriesDetail,
  BookDeletionPreview,
  ReadingLocator,
  SeriesMember,
} from "../../../shared/books.js";
import { resolveBookMetadataFields } from "../metadata/book-detail-metadata.js";
import { parseCombinedSeriesValue } from "../../../shared/series-normalization.js";
import { resolveEpubRepresentationDetails } from "./epub-representation-details.js";
import { SharedEditionMetadataService } from "../metadata/editions.js";
import { ReleaseTrackService } from "../user-state/release-tracks.js";
import {
  buildBookReadingAnalytics,
  enrichBookListItemsBatch,
  listBooksSql,
  listGenresSql,
  listSeriesSql,
  type GenresListQueryInput,
  type SeriesListQueryInput,
} from "./queries.js";
import type { EpubOpfBibliographic } from "../metadata/extractors/epub-opf.js";
import { detectIsbn } from "../metadata/extractors/epub-opf.js";
import {
  allocateBookCanonicalSlug,
  generateUniqueBookId,
  getBookBySlug,
  pendingBookIdentity,
  promoteBookSlugIfPending,
} from "./identity.js";

const BOOK_FORMATS: RepresentationFormat[] = [
  "epub",
  "pdf",
  "cbz",
  "cbr",
  "mobi",
  "azw3",
];

export class BooksService {
  private jobs: JobService | undefined;
  private readingProgress?: ReadingProgressService;
  private readingHistory?: ReadingHistoryService;
  private readingJournal?: ReadingJournalService;
  private physicalHoldings?: PhysicalHoldingService;

  private readonly editions: SharedEditionMetadataService;
  private readonly releaseTracks: ReleaseTrackService;

  constructor(
    private readonly db: Database,
    private readonly representations: RepresentationService,
    private readonly libraryMembership: LibraryMembershipService,
    private readonly files: FileService,
    private readonly metadata: MetadataService,
    private readonly metadataPolicy: MetadataPolicyService,
    private readonly metadataProvenance: MetadataProvenanceService,
    private readonly customFields: CustomFieldService,
    private readonly userState: UserStateService,
    private readonly relationships: RelationshipService,
    private readonly search: PostgresSearchIndex,
    private readonly people: PeopleService,
    editions?: SharedEditionMetadataService,
    releaseTracks?: ReleaseTrackService,
  ) {
    this.editions = editions ?? new SharedEditionMetadataService(db);
    this.releaseTracks = releaseTracks ?? new ReleaseTrackService(db);
  }

  setPhysicalHoldingService(service: PhysicalHoldingService) {
    this.physicalHoldings = service;
  }

  private async getPhysicalHoldingForBook(
    userId: string,
    bookId: string,
  ): Promise<PhysicalHoldingPublic | null> {
    if (!this.physicalHoldings) return null;
    return this.physicalHoldings.getForUser(userId, bookId);
  }

  setJobService(jobs: JobService) {
    this.jobs = jobs;
  }

  setReadingProgressService(service: ReadingProgressService) {
    this.readingProgress = service;
  }

  setReadingHistoryService(service: ReadingHistoryService) {
    this.readingHistory = service;
  }

  setReadingJournalService(service: ReadingJournalService) {
    this.readingJournal = service;
  }

  private async getReadingProgressForBook(userId: string, bookId: string) {
    if (this.readingHistory) {
      const history = await this.readingHistory.getHistory(
        userId,
        "book",
        bookId,
      );
      if (history.record) {
        const latestPosition = [
          ...(history.record.currentOccurrence?.positions ?? []),
        ].sort(
          (a, b) =>
            new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime(),
        )[0];
        return {
          locator: latestPosition
            ? this.locatorFromPosition(latestPosition.position)
            : null,
          representationId: latestPosition?.representationId ?? null,
          updatedAt: latestPosition?.observedAt ?? history.record.updatedAt,
          status: history.record.status,
        };
      }
      return null;
    }
    if (this.readingProgress) {
      const primary = await this.readingProgress.getPrimaryProgressForWork(
        userId,
        "book",
        bookId,
      );
      if (!primary) return null;
      return {
        locator: primary.progress.locator,
        representationId: primary.representationId,
        updatedAt: primary.progress.updatedAt,
        status: null,
      };
    }
    const progress = await this.userState.getReadingProgress(
      userId,
      "book",
      bookId,
    );
    return progress ? { ...progress, status: null } : null;
  }

  private locatorFromPosition(
    position: ReadingPositionAnchor,
  ): ReadingLocator | null {
    return readingLocatorFromPosition(position);
  }

  async createBook(input: {
    title: string;
    subtitle?: string;
    description?: string;
    authors?: string[];
    genres?: string[];
  }) {
    const id = await generateUniqueBookId(this.db);
    const canonicalSlug = await allocateBookCanonicalSlug(this.db, input.title);
    const identity = canonicalSlug
      ? { id, slug: canonicalSlug, slugStatus: "canonical" as const }
      : pendingBookIdentity(id);

    await this.db.insert(schema.books).values({
      id: identity.id,
      slug: identity.slug,
      slugStatus: identity.slugStatus,
      title: input.title,
      subtitle: input.subtitle,
      description: input.description,
    });

    const expressionId = generateId();
    await this.db.insert(schema.creativeWorkExpressions).values({
      id: expressionId,
      workType: "book",
      workId: id,
      label: "default",
    });

    await this.db.insert(schema.creativeWorkManifestations).values({
      id: generateId(),
      expressionId,
      label: "default",
    });

    if (input.authors?.length) {
      await this.setAuthors(id, input.authors);
    }
    if (input.genres?.length) {
      await this.setGenres(id, input.genres);
    }

    await this.indexBook(id);
    return id;
  }

  private async createPendingBook(input: { title: string }) {
    const id = await generateUniqueBookId(this.db);
    const identity = pendingBookIdentity(id);

    await this.db.insert(schema.books).values({
      id: identity.id,
      slug: identity.slug,
      slugStatus: identity.slugStatus,
      title: input.title,
    });

    const expressionId = generateId();
    await this.db.insert(schema.creativeWorkExpressions).values({
      id: expressionId,
      workType: "book",
      workId: id,
      label: "default",
    });

    await this.db.insert(schema.creativeWorkManifestations).values({
      id: generateId(),
      expressionId,
      label: "default",
    });

    await this.indexBook(id);
    return id;
  }

  async updateBook(
    id: string,
    input: Partial<{
      title: string;
      subtitle: string;
      description: string;
      coverFileId: string | null;
    }>,
  ) {
    await this.getBook(id);
    await this.db
      .update(schema.books)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(schema.books.id, id));
    await this.indexBook(id);
  }

  async deleteBook(id: string) {
    await this.getBook(id);
    const activeLoan = await this.db
      .select({ id: schema.physicalCopyLoans.id })
      .from(schema.physicalCopyLoans)
      .innerJoin(
        schema.physicalCopies,
        eq(schema.physicalCopies.id, schema.physicalCopyLoans.copyId),
      )
      .innerJoin(
        schema.physicalHoldings,
        eq(schema.physicalHoldings.id, schema.physicalCopies.holdingId),
      )
      .where(
        and(
          eq(schema.physicalHoldings.workType, "book"),
          eq(schema.physicalHoldings.workId, id),
          isNull(schema.physicalCopyLoans.returnedAt),
        ),
      )
      .limit(1);
    if (activeLoan.length > 0) {
      throw new ConflictError("Cannot delete a book while a copy is on loan");
    }
    await this.search.remove("book", id);
    // Physical holdings are user-scoped ownership records, not files: removing
    // the Work removes every user's holding for it (the FK also cascades).
    // Library memberships are intentionally left to existing behavior.
    await this.db
      .delete(schema.physicalHoldings)
      .where(
        and(
          eq(schema.physicalHoldings.workType, "book"),
          eq(schema.physicalHoldings.workId, id),
        ),
      );
    await this.db.delete(schema.books).where(eq(schema.books.id, id));
  }

  /**
   * Destructive-action summary for Work deletion confirmation. Reports every
   * dependent record class — files, manifestations, physical holdings/users,
   * Journal data, reviews, and relationships — before deletion.
   */
  async getDeletionPreview(id: string): Promise<BookDeletionPreview> {
    await this.getBook(id);
    const expressions = await this.db
      .select({ id: schema.creativeWorkExpressions.id })
      .from(schema.creativeWorkExpressions)
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, "book"),
          eq(schema.creativeWorkExpressions.workId, id),
        ),
      );
    const manifestationIds =
      expressions.length > 0
        ? (
            await this.db
              .select({ id: schema.creativeWorkManifestations.id })
              .from(schema.creativeWorkManifestations)
              .where(
                inArray(
                  schema.creativeWorkManifestations.expressionId,
                  expressions.map((e) => e.id),
                ),
              )
          ).map((m) => m.id)
        : [];
    const reps =
      manifestationIds.length > 0
        ? await this.db
            .select({ id: schema.representations.id })
            .from(schema.representations)
            .where(
              inArray(schema.representations.manifestationId, manifestationIds),
            )
        : [];
    const fileLinks =
      reps.length > 0
        ? await this.db
            .select({ fileId: schema.representationFiles.fileId })
            .from(schema.representationFiles)
            .where(
              inArray(
                schema.representationFiles.representationId,
                reps.map((r) => r.id),
              ),
            )
        : [];
    const holdings = this.physicalHoldings
      ? await this.physicalHoldings.countForWork(id)
      : { holdings: 0, users: 0 };
    const [bookmarks, annotations, reviews, rels] = await Promise.all([
      this.db
        .select({ id: schema.userBookmarks.id })
        .from(schema.userBookmarks)
        .where(
          and(
            eq(schema.userBookmarks.subjectType, "book"),
            eq(schema.userBookmarks.subjectId, id),
          ),
        ),
      this.db
        .select({ id: schema.userAnnotations.id })
        .from(schema.userAnnotations)
        .where(
          and(
            eq(schema.userAnnotations.subjectType, "book"),
            eq(schema.userAnnotations.subjectId, id),
          ),
        ),
      this.db
        .select({ id: schema.userReviews.id })
        .from(schema.userReviews)
        .where(
          and(
            eq(schema.userReviews.workType, "book"),
            eq(schema.userReviews.workId, id),
          ),
        ),
      this.relationships.listForSource("book", id),
    ]);
    return {
      representations: reps.length,
      files: new Set(fileLinks.map((f) => f.fileId)).size,
      manifestations: manifestationIds.length,
      physicalHoldings: holdings,
      journal: {
        bookmarks: bookmarks.length,
        annotations: annotations.length,
      },
      reviews: reviews.length,
      relationships: rels.length,
    };
  }

  async getBook(id: string) {
    const book = await this.db.query.books.findFirst({
      where: eq(schema.books.id, id),
    });
    if (!book) throw new NotFoundError("Book not found");
    return book;
  }

  async getBookByRef(ref: string) {
    return getBookBySlug(this.db, ref);
  }

  async ensureUserAccess(userId: string, bookId: string) {
    const membership = await this.libraryMembership.listForUser(userId, "book");
    if (membership.some((m) => m.targetId === bookId)) return;
    if (await this.physicalHoldings?.getForUser(userId, bookId)) return;
    throw new ForbiddenError("Book not in your library");
  }

  /** Reader availability for composed experiences without loading private Journal data. */
  async readableBookIds(
    userId: string,
    bookIds: string[],
  ): Promise<Set<string>> {
    if (!bookIds.length) return new Set();
    const rows = await this.db.execute<{
      id: string;
    }>(sql`SELECT DISTINCT e.work_id AS id FROM creative_work_expressions e
      JOIN creative_work_manifestations m ON m.expression_id=e.id
      JOIN representations r ON r.manifestation_id=m.id
      JOIN representation_files f ON f.representation_id=r.id
      JOIN library_memberships l ON l.target_type='book' AND l.target_id=e.work_id AND l.user_id=${userId}
      WHERE e.work_type='book' AND e.work_id IN (${sql.join(
        bookIds.map((id) => sql`${id}`),
        sql`,`,
      )}) AND r.format='epub' AND r.unavailable_at IS NULL`);
    return new Set(rows.rows.map((row) => row.id));
  }
  async canReadBook(userId: string, bookId: string): Promise<boolean> {
    try {
      await this.ensureUserAccess(userId, bookId);
    } catch (error) {
      if (error instanceof ForbiddenError) return false;
      throw error;
    }
    const reps = await this.representationsForBook(bookId);
    for (const rep of reps) {
      if (rep.format !== "epub" || rep.unavailableAt) continue;
      if (
        (await this.representations.listFilesForRepresentation(rep.id)).length
      )
        return true;
    }
    return false;
  }

  async findBookIdForRepresentation(
    representationId: string,
  ): Promise<string | null> {
    const rep = await this.representations.get(representationId);
    if (!rep.manifestationId) return null;

    const manifestation =
      await this.db.query.creativeWorkManifestations.findFirst({
        where: eq(schema.creativeWorkManifestations.id, rep.manifestationId),
      });
    if (!manifestation) return null;

    const expression = await this.db.query.creativeWorkExpressions.findFirst({
      where: eq(schema.creativeWorkExpressions.id, manifestation.expressionId),
    });
    if (!expression || expression.workType !== "book") return null;
    return expression.workId;
  }

  async ensureRepresentationAccess(userId: string, representationId: string) {
    const bookId = await this.findBookIdForRepresentation(representationId);
    if (!bookId) throw new ForbiddenError("Representation not accessible");
    await this.ensureUserAccess(userId, bookId);
    return bookId;
  }

  async listBooksForUser(
    userId: string,
    query: BookListQuery = {} as BookListQuery,
  ) {
    return listBooksSql(this.db, userId, query);
  }

  async listBooksByIdsForUser(
    userId: string,
    bookIds: string[],
  ): Promise<BookListItem[]> {
    if (bookIds.length === 0) return [];

    const accessibleIds = await this.accessibleBookIdsForUser(userId, bookIds);
    if (accessibleIds.length === 0) return [];

    const [books, membershipRows] = await Promise.all([
      this.db
        .select()
        .from(schema.books)
        .where(inArray(schema.books.id, accessibleIds)),
      this.db
        .select({
          targetId: schema.libraryMemberships.targetId,
          addedAt: schema.libraryMemberships.addedAt,
        })
        .from(schema.libraryMemberships)
        .where(
          and(
            eq(schema.libraryMemberships.userId, userId),
            eq(schema.libraryMemberships.targetType, "book"),
            inArray(schema.libraryMemberships.targetId, accessibleIds),
          ),
        ),
    ]);

    const membershipMap = new Map(
      membershipRows.map((m) => [m.targetId, m.addedAt]),
    );
    const bookById = new Map(books.map((b) => [b.id, b]));
    const orderedBooks = bookIds
      .map((id) => bookById.get(id))
      .filter((b): b is typeof schema.books.$inferSelect => Boolean(b));

    return enrichBookListItemsBatch(
      this.db,
      orderedBooks,
      userId,
      membershipMap,
    );
  }

  async listShelfArtworkSummariesForUser(userId: string, bookIds: string[]) {
    const accessibleIds = await this.accessibleBookIdsForUser(userId, bookIds);
    if (!accessibleIds.length) return [];
    const rows = await this.db
      .select({
        id: schema.books.id,
        title: schema.books.title,
        slug: schema.books.slug,
        coverFileId: schema.books.coverFileId,
      })
      .from(schema.books)
      .where(inArray(schema.books.id, accessibleIds));
    return rows.map((row) => ({
      subjectType: "book",
      subjectId: row.id,
      title: row.title,
      slug: row.slug,
      coverFileId: row.coverFileId,
      href: `/books/${row.slug}`,
    }));
  }

  /** Book access includes a personal library membership or a private physical holding. */
  async accessibleBookIdsForUser(
    userId: string,
    bookIds: string[],
  ): Promise<string[]> {
    if (bookIds.length === 0) return [];
    const [memberships, physicalIds] = await Promise.all([
      this.libraryMembership.accessibleIdsForUser(userId, "book", bookIds),
      this.physicalHoldings?.workIdsForUser(userId, bookIds) ??
        Promise.resolve(new Set<string>()),
    ]);
    return bookIds.filter((id) => memberships.has(id) || physicalIds.has(id));
  }

  async listAccessibleShelfCandidatesForUser(userId: string) {
    const memberships = await this.libraryMembership.listForUser(
      userId,
      "book",
    );
    const candidates = new Map(
      memberships.map((membership) => [
        membership.targetId,
        membership.addedAt,
      ]),
    );
    const holdings = (await this.physicalHoldings?.listForUser(userId)) ?? [];
    for (const holding of holdings) {
      if (!candidates.has(holding.workId)) {
        candidates.set(holding.workId, new Date(holding.createdAt));
      }
    }
    return [...candidates].map(([targetId, addedAt]) => ({
      targetType: "book",
      targetId,
      addedAt,
    }));
  }

  private async toListItem(
    book: typeof schema.books.$inferSelect,
    userId: string,
    addedAt?: Date,
    accessibleDigitalIds?: Set<string>,
  ): Promise<BookListItem> {
    const authors = await this.getAuthorNames(book.id);
    const genres = await this.getGenreNames(book.id);
    const series = await this.getSeriesForBook(book.id);
    const favorite = await this.userState.getFavorite(userId, "book", book.id);
    const rating = await this.userState.getRating(userId, "book", book.id);
    const progress = await this.getReadingProgressForBook(userId, book.id);
    const reps = await this.representationsForBook(book.id);
    const availableDigitalIds =
      accessibleDigitalIds ??
      (this.physicalHoldings
        ? await this.physicalHoldings.workIdsWithDigitalRepresentation([
            book.id,
          ])
        : new Set<string>());

    return {
      ...this.toPublic(book),
      authors,
      genres,
      series,
      favorite,
      rating,
      progress: progress?.locator ?? null,
      addedAt: addedAt?.toISOString() ?? null,
      representationFormats: [...new Set(reps.map((r) => r.format))],
      hasAccessibleDigital: availableDigitalIds.has(book.id),
    };
  }

  async getBookDetail(
    bookId: string,
    userId?: string,
    options?: { canReadStorage?: boolean },
  ): Promise<BookDetail> {
    const book = await this.getBook(bookId);
    const [
      authors,
      genres,
      contributors,
      tags,
      series,
      rels,
      overrides,
      allReps,
    ] = await Promise.all([
      this.db
        .select({
          id: schema.bookAuthors.id,
          name: schema.bookAuthors.name,
          sortOrder: schema.bookAuthors.sortOrder,
          peopleId: schema.bookAuthors.peopleId,
          peopleSlug: schema.people.slug,
        })
        .from(schema.bookAuthors)
        .leftJoin(
          schema.people,
          eq(schema.bookAuthors.peopleId, schema.people.id),
        )
        .where(eq(schema.bookAuthors.bookId, bookId))
        .orderBy(asc(schema.bookAuthors.sortOrder)),
      this.getGenreNames(bookId),
      this.getContributorNames(bookId),
      this.getTagNames(bookId),
      this.getSeriesForBook(bookId),
      this.relationships.listForSource("book", bookId),
      this.metadata.getOverrides("book", bookId),
      this.representationsForBook(bookId, { includeHistorical: true }),
    ]);

    const overrideMap: Record<string, unknown> = {};
    for (const o of overrides) {
      overrideMap[o.field] = o.value;
    }
    const effective = this.applyOverrides(book, overrideMap);

    // Resolve shared Expression/Manifestation bibliographic fields with explicit vs inherited provenance
    const workLanguage =
      typeof overrideMap.language === "string" ? overrideMap.language : null;
    const { expressions, editions } =
      await this.editions.resolveEditionsForWork("book", bookId, {
        title: effective.title,
        subtitle: effective.subtitle,
        coverFileId: effective.coverFileId,
        language: workLanguage,
        contributors: [
          ...authors.map((a) => ({
            name: a.name,
            role: "author",
            peopleId: a.peopleId,
            peopleSlug: a.peopleSlug ?? null,
          })),
          ...contributors.map((name) => ({
            name,
            role: "contributor",
            peopleId: null,
            peopleSlug: null,
          })),
        ],
      });

    // Attach edition-scoped custom fields
    const manifestationsWithCustomFields = await Promise.all(
      editions.map(async (ed) => ({
        ...ed,
        customFields: await this.customFields.getValuesForSubject(
          "books",
          "edition",
          ed.id,
        ),
      })),
    );

    const activeReps = allReps.filter((r) => r.status === "active");
    const historicalReps = allReps.filter((r) => r.status !== "active");

    // Batch-load representation_files, files, and storage locations
    const activeRepIds = activeReps.map((r) => r.id);
    const allFileLinks =
      await this.representations.listFilesForRepresentations(activeRepIds);
    const uniqueFileIds = [...new Set(allFileLinks.map((l) => l.fileId))];
    const fileRows =
      uniqueFileIds.length > 0
        ? await this.db
            .select()
            .from(schema.files)
            .where(inArray(schema.files.id, uniqueFileIds))
        : [];
    const fileMap = new Map(fileRows.map((f) => [f.id, f]));

    const storageLocationsMap = new Map<
      string,
      { name: string; kind: string; readOnly: boolean }
    >();
    if (options?.canReadStorage && fileRows.length > 0) {
      const locIds = [...new Set(fileRows.map((f) => f.storageLocationId))];
      const locs = await this.db
        .select()
        .from(schema.storageLocations)
        .where(inArray(schema.storageLocations.id, locIds));
      for (const loc of locs) {
        storageLocationsMap.set(loc.id, {
          name: loc.name,
          kind: loc.kind,
          readOnly: loc.kind === "read_only" || !loc.operations?.delete,
        });
      }
    }

    const linksByRep = new Map<string, typeof allFileLinks>();
    for (const l of allFileLinks) {
      const arr = linksByRep.get(l.representationId) ?? [];
      arr.push(l);
      linksByRep.set(l.representationId, arr);
    }

    const representationsWithFiles = await Promise.all(
      activeReps.map(async (rep) => {
        const links = linksByRep.get(rep.id) ?? [];
        const fileDetails = await Promise.all(
          links.map(async (link) => {
            const file = fileMap.get(link.fileId);
            if (!file) return null;
            const loc = options?.canReadStorage
              ? storageLocationsMap.get(file.storageLocationId)
              : undefined;
            const pub = options?.canReadStorage
              ? this.files.toStoragePublic(file, loc)
              : this.files.toPublic(file);
            const fileCustomFields =
              await this.customFields.getValuesForSubject(
                "books",
                "file",
                file.id,
              );
            return {
              id: pub.id,
              displayName: pub.displayName,
              mediaType: pub.mediaType,
              size: pub.size,
              role: link.role,
              missingAt: pub.missingAt,
              customFields: fileCustomFields,
              ...(options?.canReadStorage
                ? {
                    checksum: pub.checksum,
                    ...("relativePath" in pub &&
                    typeof pub.relativePath === "string"
                      ? {
                          relativePath: pub.relativePath,
                          storageLocationName: loc?.name,
                          storageKind: loc?.kind,
                          storageReadOnly: loc?.readOnly,
                        }
                      : {}),
                  }
                : {}),
            };
          }),
        );
        const files = fileDetails.filter((f): f is NonNullable<typeof f> =>
          Boolean(f),
        );
        const contentFile = files.find((f) => f.role === "content") ?? files[0];
        let capabilities;
        let technical;
        if (contentFile) {
          const details = await resolveEpubRepresentationDetails(
            this.db,
            this.files,
            contentFile.id,
            {
              size: contentFile.size,
              checksum: options?.canReadStorage
                ? (contentFile.checksum ?? null)
                : null,
              mediaType: contentFile.mediaType,
              format: rep.format,
              unavailable: Boolean(rep.unavailableAt),
              missingAt: contentFile.missingAt,
            },
          );
          if (details) {
            capabilities = details.capabilities;
            technical = details.technical;
          }
        }
        return {
          ...this.representations.toPublic(rep),
          capabilities,
          technical,
          files,
        };
      }),
    );

    const historicalRepresentations = historicalReps.map((rep) => ({
      ...this.representations.toPublic(rep),
      files: [],
    }));

    // Enrich related works (especially related audiobooks and books)
    const enrichedRelationships = await Promise.all(
      rels.map(async (r) => {
        const base = this.relationships.toPublic(r);
        if (r.targetType === "audiobook") {
          const ab = await this.db.query.audiobooks.findFirst({
            where: eq(schema.audiobooks.id, r.targetId),
          });
          if (ab) {
            const [abAuthors, abNarrators] = await Promise.all([
              this.db
                .select({ name: schema.audiobookAuthors.name })
                .from(schema.audiobookAuthors)
                .where(eq(schema.audiobookAuthors.audiobookId, ab.id))
                .orderBy(asc(schema.audiobookAuthors.sortOrder)),
              this.db
                .select({ name: schema.audiobookNarrators.name })
                .from(schema.audiobookNarrators)
                .where(eq(schema.audiobookNarrators.audiobookId, ab.id))
                .orderBy(asc(schema.audiobookNarrators.sortOrder)),
            ]);
            return {
              ...base,
              targetTitle: ab.title,
              targetSlug: ab.slug,
              targetHref: `/audiobooks/${ab.slug}`,
              targetCoverFileId: ab.coverFileId,
              targetCreators: abAuthors.map((a) => a.name),
              targetNarrators: abNarrators.map((n) => n.name),
              targetHasAccessibleMedia: true,
            };
          }
        } else if (r.targetType === "book") {
          const relatedBook = await this.db.query.books.findFirst({
            where: eq(schema.books.id, r.targetId),
          });
          if (relatedBook) {
            return {
              ...base,
              targetTitle: relatedBook.title,
              targetSlug: relatedBook.slug,
              targetHref: `/books/${relatedBook.slug}`,
              targetCoverFileId: relatedBook.coverFileId,
            };
          }
        }
        return base;
      }),
    );

    let userState = {
      favorite: false,
      rating: null as number | null,
      progress: null as ReadingLocator | null,
      progressRepresentationId: null as string | null,
    };

    let progressRecord: Awaited<
      ReturnType<BooksService["getReadingProgressForBook"]>
    > = null;
    let readingStatus: ReadingStatus | null = null;

    if (userId) {
      progressRecord = await this.getReadingProgressForBook(userId, bookId);
      userState = {
        favorite: await this.userState.getFavorite(userId, "book", bookId),
        rating: await this.userState.getRating(userId, "book", bookId),
        progress: progressRecord?.locator ?? null,
        progressRepresentationId: progressRecord?.representationId ?? null,
      };
      readingStatus = progressRecord?.status ?? null;
    }

    const progressUpdatedAt = progressRecord?.updatedAt ?? null;
    const manifestationIsbn = manifestationsWithCustomFields.find(
      (m) =>
        m.externalId &&
        (m.externalIdType === "isbn13" || m.externalIdType === "isbn"),
    )?.externalId;

    const [
      metadataFields,
      customFields,
      seriesBooks,
      journalSummary,
      physicalHolding,
      readingAnalytics,
    ] = await Promise.all([
      resolveBookMetadataFields(
        this.db,
        this.metadata,
        this.metadataPolicy,
        this.metadataProvenance,
        bookId,
        {
          title: effective.title,
          subtitle: effective.subtitle,
          description: effective.description,
          authors: authors.map((a) => a.name),
          genres,
          contributors,
          tags,
          seriesName: series?.name,
          seriesPosition: series?.position,
          coverFileId: book.coverFileId,
          manifestationIsbn: manifestationIsbn ?? null,
        },
      ),
      this.customFields.getValuesForSubjectWithGlobal("books", "item", bookId),
      userId && series
        ? this.listSeriesMembers(userId, series.id, book.slug)
        : Promise.resolve([]),
      userId != null
        ? this.buildJournalSummary(userId, bookId)
        : Promise.resolve(this.emptyJournalSummary()),
      userId != null
        ? this.getPhysicalHoldingForBook(userId, bookId)
        : Promise.resolve(null),
      userId != null
        ? buildBookReadingAnalytics(this.db, userId, bookId)
        : Promise.resolve(undefined),
    ]);

    const readingState = this.buildReadingStateDetail(
      userState.progress,
      userState.progressRepresentationId,
      progressUpdatedAt,
      readingStatus,
      representationsWithFiles,
      manifestationsWithCustomFields,
    );

    return {
      ...this.toPublic(effective),
      authors: authors.map((a) => ({
        id: a.id,
        name: a.name,
        sortOrder: a.sortOrder,
        peopleId: a.peopleId,
        peopleSlug: a.peopleSlug ?? null,
      })),
      genres,
      tags,
      series,
      expressions,
      manifestations: manifestationsWithCustomFields,
      representations: representationsWithFiles,
      historicalRepresentations,
      relationships: enrichedRelationships,
      userState,
      overrides: overrideMap,
      physicalHolding,
      metadataFields,
      customFields,
      seriesBooks,
      journalSummary,
      readingState,
      readingAnalytics,
    };
  }

  async ensureSeriesAccess(
    userId: string,
    seriesId: string,
    options?: { allowElevated?: boolean },
  ) {
    const series = await this.db.query.bookSeries.findFirst({
      where: eq(schema.bookSeries.id, seriesId),
    });
    if (!series) throw new NotFoundError("Series not found");
    if (options?.allowElevated) return series;

    const access = await this.db.$client.query(
      `SELECT 1 FROM book_series_members bsm
       WHERE bsm.series_id = $1
         AND (
           EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = $2 AND lm.target_type = 'book' AND lm.target_id = bsm.book_id)
           OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = $2 AND ph.work_type = 'book' AND ph.work_id = bsm.book_id)
         )
       LIMIT 1`,
      [seriesId, userId],
    );
    if (access.rows.length === 0) {
      throw new ForbiddenError("Series is not in your library");
    }
    return series;
  }

  async getSeriesDetail(
    seriesId: string,
    userId: string,
    currentSlug?: string,
    pagination?: { page?: number; limit?: number },
  ): Promise<BookSeriesDetail> {
    const series = await this.db.query.bookSeries.findFirst({
      where: eq(schema.bookSeries.id, seriesId),
    });
    if (!series) throw new NotFoundError("Series not found");

    const allMembers = await this.listSeriesMembers(
      userId,
      seriesId,
      currentSlug,
    );

    // Authoritative known books in series vs viewer-accessible books
    const [{ knownCount }] = await this.db
      .select({ knownCount: sql<number>`count(*)::int` })
      .from(schema.bookSeriesMembers)
      .where(eq(schema.bookSeriesMembers.seriesId, seriesId));

    const accessibleBookIds = allMembers.map((m) => m.work.id);
    const [favorite, tracked, customFields, metaRecords, authorRows] =
      await Promise.all([
        this.userState.getFavorite(userId, "book_series", seriesId),
        this.releaseTracks.isTracked(userId, "book_series", seriesId),
        this.customFields.getValuesForSubject("books", "series", seriesId),
        accessibleBookIds.length > 0
          ? this.db
              .select({
                subjectId: schema.metadataRecords.subjectId,
                payload: schema.metadataRecords.payload,
              })
              .from(schema.metadataRecords)
              .where(
                and(
                  eq(schema.metadataRecords.subjectType, "book"),
                  inArray(schema.metadataRecords.subjectId, accessibleBookIds),
                ),
              )
          : Promise.resolve([]),
        accessibleBookIds.length > 0
          ? this.db
              .select({
                name: schema.bookAuthors.name,
                peopleSlug: schema.people.slug,
              })
              .from(schema.bookAuthors)
              .leftJoin(
                schema.people,
                eq(schema.bookAuthors.peopleId, schema.people.id),
              )
              .where(inArray(schema.bookAuthors.bookId, accessibleBookIds))
              .orderBy(asc(schema.bookAuthors.sortOrder))
          : Promise.resolve([]),
      ]);

    const authors: Array<{ name: string; peopleSlug: string | null }> = [];
    for (const a of authorRows) {
      if (!authors.some((x) => x.name === a.name)) {
        authors.push({ name: a.name, peopleSlug: a.peopleSlug ?? null });
      }
    }

    const genresSet = new Set<string>();
    const formatsSet = new Set<string>();
    const publishersSet = new Set<string>();
    const languagesSet = new Set<string>();
    const years: number[] = [];
    let totalPages = 0;
    let hasPageCount = false;

    for (const m of allMembers) {
      for (const g of m.work.genres) genresSet.add(g);
      for (const f of m.work.representationFormats) formatsSet.add(f);
      if (m.work.hasPhysicalCopy) formatsSet.add("physical");
    }

    const seenPageBook = new Set<string>();
    for (const rec of metaRecords) {
      const p = rec.payload ?? {};
      if (typeof p.publisher === "string" && p.publisher.trim()) {
        publishersSet.add(p.publisher.trim());
      }
      if (typeof p.language === "string" && p.language.trim()) {
        languagesSet.add(p.language.trim());
      }
      if (typeof p.publicationDate === "string") {
        const y = parseInt(p.publicationDate.slice(0, 4), 10);
        if (Number.isFinite(y) && y > 1000 && y < 3000) years.push(y);
      }
      if (
        rec.subjectId &&
        !seenPageBook.has(rec.subjectId) &&
        typeof p.pageCount === "number" &&
        p.pageCount > 0
      ) {
        seenPageBook.add(rec.subjectId);
        totalPages += p.pageCount;
        hasPageCount = true;
      }
    }

    const ownedBooksCount = allMembers.filter(
      (m) => m.work.hasAccessibleDigital || m.work.hasPhysicalCopy,
    ).length;
    const completedBooksCount = allMembers.filter(
      (m) => m.work.readingStatus === "finished" || m.readingState?.finished,
    ).length;
    const readingBooksCount = allMembers.filter(
      (m) => m.work.readingStatus === "reading",
    ).length;
    const ratings = allMembers
      .map((m) => m.work.rating)
      .filter((r): r is number => typeof r === "number");
    const averagePersonalRating =
      ratings.length > 0
        ? Math.round(
            (ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10,
          ) / 10
        : null;

    const toActionBook = (m: SeriesMember) => {
      const prog =
        m.work.progress?.totalProgression ??
        m.work.progress?.progression ??
        null;
      return {
        id: m.work.id,
        slug: m.work.slug,
        title: m.work.title,
        coverFileId: m.work.coverFileId,
        position: m.position,
        progressPercent: prog != null ? Math.round(prog * 100) : null,
        canReadInApp:
          Boolean(m.work.hasAccessibleDigital) &&
          m.work.representationFormats.includes("epub"),
      };
    };

    const readingMember = allMembers.find(
      (m) => m.work.readingStatus === "reading",
    );
    const nextUnreadMember = allMembers.find(
      (m) =>
        m.work.readingStatus !== "finished" &&
        m.work.readingStatus !== "reading" &&
        m.work.readingStatus !== "abandoned" &&
        !m.readingState?.finished,
    );

    const limit = Math.min(Math.max(pagination?.limit ?? 50, 1), 100);
    const page = Math.max(pagination?.page ?? 1, 1);
    const total = allMembers.length;
    const totalPagesCount = total === 0 ? 0 : Math.ceil(total / limit);
    const offset = (page - 1) * limit;
    const pagedMembers = allMembers.slice(offset, offset + limit);

    return {
      id: series.id,
      name: series.name,
      description: series.description,
      authors,
      coverFileIds: allMembers
        .map((m) => m.work.coverFileId)
        .filter((id): id is string => Boolean(id))
        .slice(0, 5),
      knownBooksCount: Number(knownCount ?? allMembers.length),
      accessibleBooksCount: allMembers.length,
      ownedBooksCount,
      completedBooksCount,
      readingBooksCount,
      completionPercent:
        allMembers.length > 0
          ? Math.round((completedBooksCount / allMembers.length) * 100)
          : 0,
      favorite,
      tracked,
      continueBook: readingMember ? toActionBook(readingMember) : null,
      nextBook: nextUnreadMember ? toActionBook(nextUnreadMember) : null,
      genres: [...genresSet].sort(),
      publishers: [...publishersSet].sort(),
      publicationSpan: {
        startYear: years.length > 0 ? Math.min(...years) : null,
        endYear: years.length > 0 ? Math.max(...years) : null,
      },
      totalPages: hasPageCount ? totalPages : null,
      formats: [...formatsSet].sort(),
      languages: [...languagesSet].sort(),
      averagePersonalRating,
      customFields,
      members: pagedMembers,
      membersPage: {
        total,
        page,
        limit,
        totalPages: totalPagesCount,
        nextCursor:
          offset + pagedMembers.length < total ? String(offset + limit) : null,
        prevCursor: offset > 0 ? String(Math.max(0, offset - limit)) : null,
      },
    };
  }

  async updateSeries(
    seriesId: string,
    patch: { name?: string; description?: string | null },
  ) {
    const existing = await this.db.query.bookSeries.findFirst({
      where: eq(schema.bookSeries.id, seriesId),
    });
    if (!existing) throw new NotFoundError("Series not found");
    const updateValues: Partial<typeof schema.bookSeries.$inferInsert> = {};
    if (patch.name !== undefined) updateValues.name = patch.name;
    if (patch.description !== undefined)
      updateValues.description = patch.description;
    if (Object.keys(updateValues).length > 0) {
      await this.db
        .update(schema.bookSeries)
        .set(updateValues)
        .where(eq(schema.bookSeries.id, seriesId));
    }
    return this.db.query.bookSeries.findFirst({
      where: eq(schema.bookSeries.id, seriesId),
    });
  }

  async listSeriesMembers(
    userId: string,
    seriesId: string,
    currentSlug?: string,
  ): Promise<SeriesMember[]> {
    const members = await this.db
      .select({
        bookId: schema.bookSeriesMembers.bookId,
        position: schema.bookSeriesMembers.position,
      })
      .from(schema.bookSeriesMembers)
      .where(eq(schema.bookSeriesMembers.seriesId, seriesId))
      .orderBy(
        asc(schema.bookSeriesMembers.position),
        asc(schema.bookSeriesMembers.bookId),
      );

    if (members.length === 0) return [];
    const memberBookIds = members.map((m) => m.bookId);
    const accessibleIds = await this.accessibleBookIdsForUser(
      userId,
      memberBookIds,
    );
    if (accessibleIds.length === 0) return [];

    const accessibleSet = new Set(accessibleIds);
    const [bookRows, membershipRows] = await Promise.all([
      this.db
        .select()
        .from(schema.books)
        .where(inArray(schema.books.id, accessibleIds)),
      this.db
        .select({
          targetId: schema.libraryMemberships.targetId,
          addedAt: schema.libraryMemberships.addedAt,
        })
        .from(schema.libraryMemberships)
        .where(
          and(
            eq(schema.libraryMemberships.userId, userId),
            eq(schema.libraryMemberships.targetType, "book"),
            inArray(schema.libraryMemberships.targetId, accessibleIds),
          ),
        ),
    ]);

    const addedAtMap = new Map(
      membershipRows.map((m) => [m.targetId, m.addedAt]),
    );
    const enriched = await enrichBookListItemsBatch(
      this.db,
      bookRows,
      userId,
      addedAtMap,
    );
    const enrichedById = new Map(enriched.map((item) => [item.id, item]));

    const result: SeriesMember[] = [];
    for (const member of members) {
      if (!accessibleSet.has(member.bookId)) continue;
      const work = enrichedById.get(member.bookId);
      if (!work) continue;
      const locator = work.progress ?? null;
      const progression =
        locator?.totalProgression ?? locator?.progression ?? 0;
      result.push({
        work,
        position: member.position,
        current: currentSlug != null && work.slug === currentSlug,
        readingState: {
          progress: locator,
          finished: work.readingStatus
            ? work.readingStatus === "finished"
            : progression >= 0.99,
        },
      });
    }

    return result;
  }

  private emptyJournalSummary(): BookJournalSummary {
    return {
      bookmarkCount: 0,
      annotationCount: 0,
      journalEntryCount: 0,
      recent: [],
    };
  }

  private async buildJournalSummary(
    userId: string,
    bookId: string,
  ): Promise<BookJournalSummary> {
    const bookmarks = await this.userState.listBookmarks(
      userId,
      "book",
      bookId,
    );
    const annotations = await this.userState.listAnnotations(
      userId,
      "book",
      bookId,
    );
    const journalEntries =
      (await this.readingJournal?.list(userId, {
        workType: "book",
        workId: bookId,
      })) ?? [];

    const quoteCountApprox = annotations.filter(
      (a) => a.highlightText && !a.note,
    ).length;

    const sortedBookmarks = [...bookmarks].sort((a, b) =>
      this.compareLocators(a.locator, b.locator),
    );
    const sortedAnnotations = [...annotations].sort((a, b) =>
      this.compareLocators(a.locator, b.locator),
    );

    const recent = [
      ...sortedBookmarks.slice(0, 3).map((b) => ({
        kind: "bookmark" as const,
        id: b.id,
        label: b.label ?? undefined,
        locator: b.locator,
        representationId: b.representationId,
      })),
      ...sortedAnnotations.slice(0, 3).map((a) => ({
        kind: "annotation" as const,
        id: a.id,
        highlightText: a.highlightText ?? undefined,
        note: a.note ?? undefined,
        locator: a.locator,
        representationId: a.representationId,
      })),
    ]
      .sort((a, b) => this.compareLocators(a.locator, b.locator))
      .slice(0, 3);

    return {
      bookmarkCount: bookmarks.length,
      annotationCount: annotations.length,
      quoteCountApprox: quoteCountApprox > 0 ? quoteCountApprox : undefined,
      journalEntryCount: journalEntries.length,
      recent,
    };
  }

  private compareLocators(a: ReadingLocator, b: ReadingLocator): number {
    const ap = a.totalProgression ?? a.progression ?? 0;
    const bp = b.totalProgression ?? b.progression ?? 0;
    return ap - bp;
  }

  private buildReadingStateDetail(
    progress: ReadingLocator | null,
    progressRepresentationId: string | null,
    progressUpdatedAt: string | null,
    status: ReadingStatus | null,
    representations: BookDetail["representations"],
    manifestations: Array<{ id: string; label: string | null }>,
  ): BookReadingStateDetail {
    const epubReps = representations.filter(
      (r) => r.format === "epub" && !r.unavailableAt,
    );
    const readerTarget =
      epubReps.find((r) => r.id === progressRepresentationId) ??
      epubReps[0] ??
      null;

    const progression =
      progress?.totalProgression ?? progress?.progression ?? 0;
    const started = status ? status !== "to_read" : progression > 0;
    const finished = status ? status === "finished" : progression >= 0.99;

    let activeRepresentationLabel: string | null = null;
    if (progressRepresentationId) {
      const rep = representations.find(
        (r) => r.id === progressRepresentationId,
      );
      if (rep?.manifestationId) {
        const manifestation = manifestations.find(
          (m) => m.id === rep.manifestationId,
        );
        activeRepresentationLabel =
          manifestation?.label ?? rep.format.toUpperCase();
      } else if (rep) {
        activeRepresentationLabel = rep.format.toUpperCase();
      }
    }

    return {
      progress,
      progressRepresentationId,
      progressUpdatedAt,
      status,
      activeRepresentationLabel,
      finished,
      started,
      canContinueInReader: readerTarget != null && !finished,
      readerTargetRepresentationId: readerTarget?.id ?? null,
    };
  }

  private applyOverrides(
    book: typeof schema.books.$inferSelect,
    overrides: Record<string, unknown>,
  ) {
    return {
      ...book,
      title: (overrides.title as string) ?? book.title,
      subtitle: Object.hasOwn(overrides, "subtitle")
        ? (overrides.subtitle as string | null)
        : book.subtitle,
      description: Object.hasOwn(overrides, "description")
        ? (overrides.description as string | null)
        : book.description,
    };
  }

  async setAuthors(bookId: string, authors: string[]) {
    await this.getBook(bookId);
    await this.replaceAuthorsWithCredits(bookId, authors);
    await this.indexBook(bookId);
  }

  async setGenres(bookId: string, genres: string[]) {
    await this.getBook(bookId);
    await this.db
      .delete(schema.bookGenres)
      .where(eq(schema.bookGenres.bookId, bookId));
    for (const name of genres) {
      await this.db.insert(schema.bookGenres).values({
        id: generateId(),
        bookId,
        name,
      });
    }
    await this.indexBook(bookId);
  }

  async setContributors(bookId: string, contributors: string[]) {
    await this.getBook(bookId);
    await this.people.syncTargetCredits(
      "book",
      bookId,
      contributors.map((name, i) => ({
        name,
        role: "contributor",
        sortOrder: i,
      })),
    );
    await this.db
      .delete(schema.bookContributors)
      .where(eq(schema.bookContributors.bookId, bookId));
    for (let i = 0; i < contributors.length; i++) {
      await this.db.insert(schema.bookContributors).values({
        id: generateId(),
        bookId,
        name: contributors[i]!,
        sortOrder: i,
      });
    }
    await this.indexBook(bookId);
  }

  async setTags(bookId: string, tags: string[]) {
    await this.getBook(bookId);
    await this.db
      .delete(schema.bookTags)
      .where(eq(schema.bookTags.bookId, bookId));
    for (const name of tags) {
      await this.db.insert(schema.bookTags).values({
        id: generateId(),
        bookId,
        name,
      });
    }
    await this.indexBook(bookId);
  }

  async setSeriesByName(
    bookId: string,
    seriesName: string | null,
    position?: number,
  ) {
    await this.getBook(bookId);
    await this.db
      .delete(schema.bookSeriesMembers)
      .where(eq(schema.bookSeriesMembers.bookId, bookId));

    if (!seriesName?.trim()) return;

    const normalized = parseCombinedSeriesValue(seriesName);
    const name = normalized.name;
    const resolvedPosition = position ?? normalized.position ?? undefined;

    let series = await this.db.query.bookSeries.findFirst({
      where: eq(schema.bookSeries.name, name),
    });
    if (!series) {
      const seriesId = generateId();
      await this.db.insert(schema.bookSeries).values({
        id: seriesId,
        name,
      });
      series = { id: seriesId, name, description: null, createdAt: new Date() };
    }

    await this.db.insert(schema.bookSeriesMembers).values({
      id: generateId(),
      seriesId: series.id,
      bookId,
      position: resolvedPosition ?? null,
    });
    await this.indexBook(bookId);
  }

  async applyIngestedMetadata(
    ...args: Parameters<BooksService["applyIngestedMetadataLocked"]>
  ) {
    return this.metadata.withSubjectWrite("book", args[0], () =>
      this.applyIngestedMetadataLocked(...args),
    );
  }

  private async applyIngestedMetadataLocked(
    bookId: string,
    sources: {
      merged: Partial<{
        title: string;
        subtitle: string;
        description: string;
        authors: string[];
        genres: string[];
        isbn13: string;
      }>;
      opfIdentifiers?: EpubOpfBibliographic["identifiers"];
      manifestationId: string;
      skipFieldWrites?: boolean;
    },
  ) {
    const book = await this.getBook(bookId);
    const overrides = await this.metadata.getOverrides("book", bookId);
    const overriddenFields = new Set(overrides.map((o) => o.field));
    const merged = sources.merged;

    if (!sources.skipFieldWrites) {
      const updates: Partial<{
        title: string;
        subtitle: string;
        description: string;
      }> = {};

      if (!overriddenFields.has("title") && merged.title) {
        updates.title = merged.title;
      }
      if (!overriddenFields.has("subtitle") && merged.subtitle) {
        updates.subtitle = merged.subtitle;
      }
      if (!overriddenFields.has("description") && merged.description) {
        updates.description = merged.description;
      }

      if (Object.keys(updates).length > 0) {
        await this.db
          .update(schema.books)
          .set({ ...updates, updatedAt: new Date() })
          .where(eq(schema.books.id, bookId));
      }

      if (!overriddenFields.has("authors") && merged.authors?.length) {
        await this.replaceAuthors(bookId, merged.authors);
      }

      if (!overriddenFields.has("genres") && merged.genres?.length) {
        await this.replaceGenres(bookId, merged.genres);
      }
    }

    const isbnFromMerge = merged.isbn13;
    const isbnFromOpf = sources.opfIdentifiers?.length
      ? detectIsbn(sources.opfIdentifiers)
      : undefined;
    const opfIsbn = isbnFromOpf?.value.replace(/[-\s]/g, "");
    const isbn = isbnFromMerge
      ? { type: "isbn13" as const, value: isbnFromMerge.replace(/-/g, "") }
      : isbnFromOpf && opfIsbn
        ? {
            type: /^97[89]\d{10}$/.test(opfIsbn)
              ? "isbn13"
              : /^\d{9}[\dXx]$/.test(opfIsbn)
                ? "isbn10"
                : isbnFromOpf.type,
            value: opfIsbn,
          }
        : undefined;

    if (isbn) {
      const manifestation =
        await this.db.query.creativeWorkManifestations.findFirst({
          where: eq(
            schema.creativeWorkManifestations.id,
            sources.manifestationId,
          ),
        });
      if (manifestation && !manifestation.externalId) {
        await this.db
          .update(schema.creativeWorkManifestations)
          .set({
            externalIdType: isbn.type,
            externalId: isbn.value,
          })
          .where(
            eq(schema.creativeWorkManifestations.id, sources.manifestationId),
          );
      }
    }

    const finalTitle =
      (!overriddenFields.has("title") && merged.title) || book.title;
    await promoteBookSlugIfPending(this.db, bookId, finalTitle);
  }

  private async replaceAuthors(bookId: string, authors: string[]) {
    await this.replaceAuthorsWithCredits(bookId, authors);
  }

  private async replaceAuthorsWithCredits(bookId: string, authors: string[]) {
    const resolved = await this.people.syncTargetCredits(
      "book",
      bookId,
      authors.map((name, i) => ({ name, role: "author", sortOrder: i })),
    );
    await this.db
      .delete(schema.bookAuthors)
      .where(eq(schema.bookAuthors.bookId, bookId));
    for (let i = 0; i < authors.length; i++) {
      await this.db.insert(schema.bookAuthors).values({
        id: generateId(),
        bookId,
        name: authors[i]!,
        peopleId: resolved.get(authors[i]!),
        sortOrder: i,
      });
    }
  }

  private async replaceGenres(bookId: string, genres: string[]) {
    await this.db
      .delete(schema.bookGenres)
      .where(eq(schema.bookGenres.bookId, bookId));
    for (const name of genres) {
      await this.db.insert(schema.bookGenres).values({
        id: generateId(),
        bookId,
        name,
      });
    }
  }

  async setSeries(bookId: string, seriesId: string | null, position?: number) {
    await this.getBook(bookId);
    await this.db
      .delete(schema.bookSeriesMembers)
      .where(eq(schema.bookSeriesMembers.bookId, bookId));
    if (seriesId) {
      await this.db.insert(schema.bookSeriesMembers).values({
        id: generateId(),
        seriesId,
        bookId,
        position: position ?? null,
      });
    }
  }

  async listSeriesForUser(userId: string, query: SeriesListQueryInput = {}) {
    return listSeriesSql(this.db, userId, query);
  }

  async listSeries() {
    return this.db
      .select()
      .from(schema.bookSeries)
      .orderBy(asc(schema.bookSeries.name));
  }

  async listGenresForUser(userId: string, query: GenresListQueryInput = {}) {
    return listGenresSql(this.db, userId, query);
  }

  async listAuthorsForUser(userId: string) {
    const memberships = await this.libraryMembership.listForUser(
      userId,
      "book",
    );
    if (memberships.length === 0) return [];
    const bookIds = memberships.map((m) => m.targetId);
    const rows = await this.db
      .select({ name: schema.bookAuthors.name })
      .from(schema.bookAuthors)
      .where(inArray(schema.bookAuthors.bookId, bookIds));
    const names = [...new Set(rows.map((r) => r.name))];
    return names.sort((a, b) => a.localeCompare(b));
  }

  async findDuplicateBookByChecksum(
    checksum: string,
  ): Promise<{ workType: "book"; workId: string } | null> {
    const sameChecksum = await this.db
      .select({ bookId: schema.creativeWorkExpressions.workId })
      .from(schema.representationFiles)
      .innerJoin(
        schema.representations,
        eq(
          schema.representationFiles.representationId,
          schema.representations.id,
        ),
      )
      .innerJoin(
        schema.files,
        eq(schema.representationFiles.fileId, schema.files.id),
      )
      .innerJoin(
        schema.creativeWorkManifestations,
        eq(
          schema.representations.manifestationId,
          schema.creativeWorkManifestations.id,
        ),
      )
      .innerJoin(
        schema.creativeWorkExpressions,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .where(
        and(
          eq(schema.files.checksum, checksum),
          eq(schema.creativeWorkExpressions.workType, "book"),
        ),
      )
      .limit(1);
    if (sameChecksum[0]) {
      return { workType: "book", workId: sameChecksum[0].bookId };
    }
    return null;
  }

  async createBookRepresentation(params: {
    fileId: string;
    title: string;
    userId?: string;
  }) {
    const file = await this.files.getFile(params.fileId);
    const format = inferFormatFromPath(file.relativePath);

    if (!BOOK_FORMATS.includes(format as RepresentationFormat)) {
      throw new Error("not_a_book_format");
    }

    const existing = await this.representations.findByFileId(params.fileId);
    if (existing.length > 0) {
      const rep = existing[0]!;
      const manifestation = rep.manifestationId
        ? await this.db.query.creativeWorkManifestations.findFirst({
            where: eq(
              schema.creativeWorkManifestations.id,
              rep.manifestationId,
            ),
          })
        : undefined;
      const expression = manifestation
        ? await this.db.query.creativeWorkExpressions.findFirst({
            where: eq(
              schema.creativeWorkExpressions.id,
              manifestation.expressionId,
            ),
          })
        : undefined;
      return {
        bookId: expression?.workId ?? "",
        expressionId: expression?.id ?? "",
        manifestationId: rep.manifestationId,
        representationId: rep.id,
        alreadyLinked: true,
      };
    }

    const bookId = await this.createPendingBook({ title: params.title });

    const expression = await this.db.query.creativeWorkExpressions.findFirst({
      where: and(
        eq(schema.creativeWorkExpressions.workType, "book"),
        eq(schema.creativeWorkExpressions.workId, bookId),
      ),
    });

    const expressionId = expression?.id ?? generateId();
    if (!expression) {
      await this.db.insert(schema.creativeWorkExpressions).values({
        id: expressionId,
        workType: "book",
        workId: bookId,
      });
    }

    const manifestationId = generateId();
    await this.db.insert(schema.creativeWorkManifestations).values({
      id: manifestationId,
      expressionId,
      label: format,
    });

    const representationId = await this.representations.create({
      format,
      domainModule: "books",
      manifestationId,
    });

    await this.representations.linkFile(
      representationId,
      params.fileId,
      "content",
    );

    if (params.userId) {
      await this.libraryMembership.ensureWorkMembership(
        params.userId,
        "book",
        bookId,
      );
    }

    return {
      bookId,
      expressionId,
      manifestationId,
      representationId,
      alreadyLinked: false,
    };
  }

  async associateFile(fileId: string, userId?: string) {
    const file = await this.files.getFile(fileId);
    const format = inferFormatFromPath(file.relativePath);

    if (!BOOK_FORMATS.includes(format as RepresentationFormat)) {
      return { skipped: true as const, reason: "not_a_book_format" };
    }

    const existing = await this.representations.findByFileId(fileId);
    if (existing.length > 0) {
      return {
        skipped: true as const,
        reason: "already_associated",
        representationId: existing[0]!.id,
      };
    }

    const title = titleFromPath(file.relativePath);
    const created = await this.createBookRepresentation({
      fileId,
      title,
      userId,
    });

    await this.indexBook(created.bookId);

    if (this.jobs) {
      await this.jobs.enqueue(JOB_TYPES.METADATA_INGEST, {
        fileId,
        bookId: created.bookId,
        representationId: created.representationId,
        manifestationId: created.manifestationId,
        userId,
      });
    }

    return {
      skipped: false as const,
      bookId: created.bookId,
      expressionId: created.expressionId,
      manifestationId: created.manifestationId,
      representationId: created.representationId,
    };
  }

  async indexBook(bookId: string) {
    const book = await this.getBook(bookId);
    const authors = await this.getAuthorNames(bookId);
    const genres = await this.getGenreNames(bookId);
    await this.search.upsert({
      entityType: "book",
      entityId: bookId,
      title: book.title,
      body: [book.subtitle, book.description, ...authors, ...genres]
        .filter(Boolean)
        .join(" "),
    });
  }

  async listAllBookIds(): Promise<string[]> {
    const rows = await this.db
      .select({ id: schema.books.id })
      .from(schema.books);
    return rows.map((r) => r.id);
  }

  async getAuthorNames(bookId: string) {
    const rows = await this.db
      .select({ name: schema.bookAuthors.name })
      .from(schema.bookAuthors)
      .where(eq(schema.bookAuthors.bookId, bookId))
      .orderBy(asc(schema.bookAuthors.sortOrder));
    return rows.map((r) => r.name);
  }

  async getGenreNames(bookId: string) {
    const rows = await this.db
      .select({ name: schema.bookGenres.name })
      .from(schema.bookGenres)
      .where(eq(schema.bookGenres.bookId, bookId));
    return rows.map((r) => r.name);
  }

  async getContributorNames(bookId: string) {
    const rows = await this.db
      .select({ name: schema.bookContributors.name })
      .from(schema.bookContributors)
      .where(eq(schema.bookContributors.bookId, bookId))
      .orderBy(asc(schema.bookContributors.sortOrder));
    return rows.map((r) => r.name);
  }

  async getTagNames(bookId: string) {
    const rows = await this.db
      .select({ name: schema.bookTags.name })
      .from(schema.bookTags)
      .where(eq(schema.bookTags.bookId, bookId));
    return rows.map((r) => r.name);
  }

  async getMetadataIngestTarget(bookId: string) {
    const reps = await this.representationsForBook(bookId);
    const rep = reps.find((r) => !r.unavailableAt) ?? reps[0];
    if (!rep?.manifestationId) return null;

    const fileLinks = await this.representations.listFilesForRepresentation(
      rep.id,
    );
    const contentLink =
      fileLinks.find((f) => f.role === "content") ?? fileLinks[0];
    if (!contentLink) return null;

    return {
      fileId: contentLink.fileId,
      representationId: rep.id,
      manifestationId: rep.manifestationId,
    };
  }

  async getSeriesForBook(bookId: string) {
    const row = await this.db
      .select({
        id: schema.bookSeries.id,
        name: schema.bookSeries.name,
        position: schema.bookSeriesMembers.position,
      })
      .from(schema.bookSeriesMembers)
      .innerJoin(
        schema.bookSeries,
        eq(schema.bookSeriesMembers.seriesId, schema.bookSeries.id),
      )
      .where(eq(schema.bookSeriesMembers.bookId, bookId))
      .limit(1);
    if (!row[0]) return null;
    return {
      id: row[0].id,
      name: row[0].name,
      position: row[0].position,
    };
  }

  private async representationsForBook(
    bookId: string,
    options?: { includeHistorical?: boolean },
  ) {
    const expressions = await this.db
      .select({ id: schema.creativeWorkExpressions.id })
      .from(schema.creativeWorkExpressions)
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, "book"),
          eq(schema.creativeWorkExpressions.workId, bookId),
        ),
      );

    if (expressions.length === 0) return [];

    const manifestationIds = (
      await this.db
        .select({ id: schema.creativeWorkManifestations.id })
        .from(schema.creativeWorkManifestations)
        .where(
          inArray(
            schema.creativeWorkManifestations.expressionId,
            expressions.map((e) => e.id),
          ),
        )
    ).map((m) => m.id);

    if (manifestationIds.length === 0) return [];

    return this.db
      .select()
      .from(schema.representations)
      .where(
        options?.includeHistorical
          ? inArray(schema.representations.manifestationId, manifestationIds)
          : and(
              inArray(schema.representations.manifestationId, manifestationIds),
              eq(schema.representations.status, "active"),
            ),
      );
  }

  toPublic(book: typeof schema.books.$inferSelect) {
    return {
      id: book.id,
      slug: book.slug,
      slugStatus: book.slugStatus as "pending" | "canonical",
      title: book.title,
      subtitle: book.subtitle,
      description: book.description,
      coverFileId: book.coverFileId,
      createdAt: book.createdAt.toISOString(),
      updatedAt: book.updatedAt.toISOString(),
    };
  }
}
