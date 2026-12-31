import { createHash } from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import type { AppContext } from "../../context.js";
import * as schema from "../../db/schema.js";
import {
  AppError,
  ForbiddenError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  goodreadsImportOptionsSchema,
  goodreadsImportRecordSchema,
  type GoodreadsImportOptions,
  type GoodreadsImportRecord,
} from "../../../shared/goodreads-import.js";
import { equivalentIsbns, normalizeBookIsbn } from "../../../shared/isbn.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import type { TaskImportResultSummary } from "../../../shared/task-platform.js";
import type { AuthUser } from "../authorization/service.js";
import { PhysicalRegistrationService } from "../books/physical-registration.js";

const GOODREADS_PROVIDER_KEY = "goodreads.import";
const GOODREADS_SOURCE_TYPE = "goodreads";
const IMPORT_BATCH_SIZE = 25;
const MAX_SOURCE_LOOKUPS = 100;
const MAX_IMPORTED_OCCURRENCES = 1000;
const MAX_REPORTED_COPIES = 100;

interface WorkMatch {
  workId: string;
  manifestationId: string | null;
  byIdentifier: boolean;
}

type ImportCounters = TaskImportResultSummary;

function normalizedIdentity(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function sourceToken(record: GoodreadsImportRecord): string {
  if (record.goodreadsId) return `goodreads:${record.goodreadsId}`;
  const isbn = record.isbn13 ?? record.isbn10;
  const identity = [
    isbn,
    normalizedIdentity(record.title),
    ...record.authors.map(normalizedIdentity),
    record.publicationYear,
    record.publisher,
    record.binding,
  ].join("|");
  return `fallback:${createHash("sha256").update(identity).digest("hex")}`;
}

function stableUuid(seed: string): string {
  const bytes = createHash("sha256").update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function importedIsbn(record: GoodreadsImportRecord): string | null {
  const normalized = normalizeBookIsbn(record.isbn13 ?? record.isbn10 ?? "");
  return normalized ? (equivalentIsbns(normalized)[0] ?? null) : null;
}

function sameIsbn(value: string | null, expected: string): boolean {
  const normalized = normalizeBookIsbn(value ?? "");
  return normalized !== null && equivalentIsbns(normalized).includes(expected);
}

function dateAtNoonUtc(value: string): string {
  return `${value}T12:00:00.000Z`;
}

function authorsMatch(
  candidateAuthors: string[],
  importedAuthors: string[],
): boolean {
  if (!importedAuthors.length) return true;
  const expected = new Set(importedAuthors.map(normalizedIdentity));
  return candidateAuthors.some((author) =>
    expected.has(normalizedIdentity(author)),
  );
}

function parseManifestationMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

async function manifestationForWork(ctx: AppContext, workId: string) {
  const [row] = await ctx.db
    .select({ id: schema.creativeWorkManifestations.id })
    .from(schema.creativeWorkExpressions)
    .innerJoin(
      schema.creativeWorkManifestations,
      eq(
        schema.creativeWorkManifestations.expressionId,
        schema.creativeWorkExpressions.id,
      ),
    )
    .where(
      and(
        eq(schema.creativeWorkExpressions.workType, "book"),
        eq(schema.creativeWorkExpressions.workId, workId),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

function localCandidate(
  candidates: Awaited<
    ReturnType<PhysicalRegistrationService["search"]>
  >["candidates"],
  record: GoodreadsImportRecord,
  isbn?: string | null,
): { match: WorkMatch | null; ambiguous: boolean } {
  const local = candidates.filter(
    (candidate) => candidate.source === "local" && candidate.workId,
  );
  const uniqueByWork = new Map(
    local.map((candidate) => [candidate.workId!, candidate]),
  );
  const exact = [...uniqueByWork.values()].filter((candidate) => {
    if (isbn) {
      return candidate.manifestations.some((manifestation) =>
        sameIsbn(manifestation.externalId, isbn),
      );
    }
    return (
      normalizedIdentity(candidate.title) ===
        normalizedIdentity(record.title) &&
      authorsMatch(candidate.authors, record.authors)
    );
  });
  if (exact.length > 1) return { match: null, ambiguous: true };
  if (exact.length === 0) return { match: null, ambiguous: false };
  const candidate = exact[0]!;
  const manifestationId = isbn
    ? (candidate.manifestations.find((manifestation) =>
        sameIsbn(manifestation.externalId, isbn),
      )?.id ?? null)
    : null;
  return {
    match: {
      workId: candidate.workId!,
      manifestationId,
      byIdentifier: Boolean(isbn),
    },
    ambiguous: false,
  };
}

async function findStoredGoodreadsMatch(
  ctx: AppContext,
  record: GoodreadsImportRecord,
): Promise<WorkMatch | null> {
  if (!record.goodreadsId) return null;
  const matches = await ctx.db
    .select({
      workId: schema.metadataRecords.subjectId,
      payload: schema.metadataRecords.payload,
    })
    .from(schema.metadataRecords)
    .innerJoin(
      schema.books,
      eq(schema.books.id, schema.metadataRecords.subjectId),
    )
    .where(
      and(
        eq(schema.metadataRecords.providerKey, GOODREADS_PROVIDER_KEY),
        eq(schema.metadataRecords.subjectType, "book"),
        or(
          eq(schema.metadataRecords.externalId, record.goodreadsId),
          sql`${schema.metadataRecords.payload}->'goodreadsBookIds' @> ${JSON.stringify([record.goodreadsId])}::jsonb`,
        ),
      ),
    )
    .limit(2);
  if (matches.length !== 1 || !matches[0]?.workId) return null;
  const manifestationId = parseManifestationMap(
    matches[0].payload.goodreadsManifestations,
  )[record.goodreadsId];
  return {
    workId: matches[0].workId,
    manifestationId: manifestationId ?? null,
    byIdentifier: Boolean(manifestationId),
  };
}

async function resolveLocalWork(
  ctx: AppContext,
  registration: PhysicalRegistrationService,
  userId: string,
  record: GoodreadsImportRecord,
  allowProviderLookup: boolean,
  onProviderLookup: () => void,
): Promise<{
  match: WorkMatch | null;
  ambiguous: boolean;
}> {
  const stored = await findStoredGoodreadsMatch(ctx, record);
  if (stored) return { match: stored, ambiguous: false };

  const isbn = importedIsbn(record);
  if (isbn) {
    const result = await registration.search(userId, {
      isbn,
      providers: false,
    });
    const byIsbn = localCandidate(result.candidates, record, isbn);
    if (byIsbn.match || byIsbn.ambiguous) return byIsbn;
  }

  const titleResult = await registration.search(userId, {
    title: record.title,
    author: record.authors[0],
    providers: false,
  });
  const byTitle = localCandidate(titleResult.candidates, record);
  if (byTitle.match || byTitle.ambiguous) return byTitle;

  if (!allowProviderLookup) return { match: null, ambiguous: false };
  onProviderLookup();
  const providerResult = await registration.search(userId, {
    ...(isbn ? { isbn } : { title: record.title, author: record.authors[0] }),
    providers: true,
  });
  const providerCandidates = providerResult.candidates.filter(
    (candidate) => candidate.source !== "local",
  );
  const resolved = new Map<string, WorkMatch>();
  for (const candidate of providerCandidates) {
    if (candidate.isbn) {
      const providerIsbn = normalizeBookIsbn(candidate.isbn);
      if (providerIsbn) {
        const byProviderIsbn = await registration.search(userId, {
          isbn: providerIsbn,
          providers: false,
        });
        const isbnMatch = localCandidate(
          byProviderIsbn.candidates,
          record,
          equivalentIsbns(providerIsbn)[0]!,
        );
        if (isbnMatch.ambiguous) return isbnMatch;
        if (isbnMatch.match)
          resolved.set(isbnMatch.match.workId, isbnMatch.match);
      }
    }
    if (
      candidate.title &&
      normalizedIdentity(candidate.title) !== normalizedIdentity(record.title)
    ) {
      const byProviderTitle = await registration.search(userId, {
        title: candidate.title,
        author: candidate.authors[0],
        providers: false,
      });
      const titleMatch = localCandidate(byProviderTitle.candidates, {
        ...record,
        title: candidate.title,
        authors: candidate.authors,
      });
      if (titleMatch.ambiguous) return titleMatch;
      if (titleMatch.match)
        resolved.set(titleMatch.match.workId, titleMatch.match);
    }
  }
  if (resolved.size > 1) return { match: null, ambiguous: true };
  return { match: [...resolved.values()][0] ?? null, ambiguous: false };
}

function validateRecord(record: GoodreadsImportRecord): void {
  if (!record.title.trim() || record.title.length > 250)
    throw new ValidationError("Title is missing or exceeds 250 characters");
  if (
    record.authors.length > 30 ||
    record.authors.some((author) => !author.trim() || author.length > 250)
  )
    throw new ValidationError("Author data is invalid");
  if (record.goodreadsId && record.goodreadsId.length > 100)
    throw new ValidationError("Goodreads identifier is too long");
  if (record.review && record.review.length > 50_000)
    throw new ValidationError("Review exceeds the supported length");
  if (record.privateNotes && record.privateNotes.length > 20_000)
    throw new ValidationError("Private notes exceed the supported length");
  if (record.customShelves.some((shelf) => shelf.length > 120))
    throw new ValidationError("A personal shelf name exceeds 120 characters");
  if ((record.readCount ?? 0) > MAX_IMPORTED_OCCURRENCES)
    throw new ValidationError(
      `Read count exceeds the ${MAX_IMPORTED_OCCURRENCES} occurrence limit`,
    );
  if ((record.ownedCopies ?? 0) > MAX_REPORTED_COPIES)
    throw new ValidationError(
      `Owned copies exceeds the ${MAX_REPORTED_COPIES} copy limit`,
    );
}

async function storeGoodreadsIdentity(
  ctx: AppContext,
  workId: string,
  record: GoodreadsImportRecord,
  includeMetadata: boolean,
  manifestationId: string | null,
): Promise<void> {
  const existing = await ctx.db.query.metadataRecords.findFirst({
    where: and(
      eq(schema.metadataRecords.providerKey, GOODREADS_PROVIDER_KEY),
      eq(schema.metadataRecords.subjectType, "book"),
      eq(schema.metadataRecords.subjectId, workId),
    ),
  });
  const previous = existing?.payload ?? {};
  const previousIds = Array.isArray(previous.goodreadsBookIds)
    ? previous.goodreadsBookIds.filter(
        (value): value is string => typeof value === "string",
      )
    : [];
  const goodreadsBookIds = record.goodreadsId
    ? [...new Set([...previousIds, record.goodreadsId])]
    : previousIds;
  const manifestations = parseManifestationMap(
    previous.goodreadsManifestations,
  );
  if (record.goodreadsId && manifestationId)
    manifestations[record.goodreadsId] = manifestationId;

  const payload: Record<string, unknown> = {
    ...previous,
    goodreadsBookIds,
    goodreadsManifestations: manifestations,
    source: "goodreads-csv",
  };
  if (includeMetadata) {
    const fields: Record<string, unknown> = {
      title: record.title,
      authors: record.authors,
      isbn10: record.isbn10,
      isbn13: record.isbn13,
      publisher: record.publisher,
      binding: record.binding,
      numberOfPages: record.pages,
      yearPublished: record.publicationYear,
      originalPublicationYear: record.originalPublicationYear,
      dateAdded: record.dateAdded,
    };
    for (const [key, value] of Object.entries(fields))
      if (value !== null && value !== undefined) payload[key] = value;
  }

  await ctx.metadata.storeRecord({
    providerKey: GOODREADS_PROVIDER_KEY,
    externalId: record.goodreadsId ?? existing?.externalId ?? undefined,
    subjectType: "book",
    subjectId: workId,
    payload,
  });
}

async function importedUser(
  ctx: AppContext,
  userId: string,
): Promise<AuthUser> {
  const user = await ctx.db.query.users.findFirst({
    where: eq(schema.users.id, userId),
  });
  if (!user) throw new ValidationError("Import owner no longer exists");
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    discriminator: user.discriminator,
    profileHandle: user.profileHandle,
    locale: user.locale,
    permissions: await ctx.authz.loadUserPermissions(userId),
    roleNames: await ctx.authz.loadUserRoleNames(userId),
    sessionId: "",
  };
}

async function ensurePrivateShelf(
  ctx: AppContext,
  user: AuthUser,
  shelfName: string,
  shelvesByNormalizedName: Map<string, string>,
): Promise<string> {
  const normalized = normalizedIdentity(shelfName);
  const cached = shelvesByNormalizedName.get(normalized);
  if (cached) return cached;

  const rows = await ctx.db
    .select()
    .from(schema.shelves)
    .where(eq(schema.shelves.ownerUserId, user.id));
  const existing = rows.find(
    (shelf) =>
      shelf.kind === "basic" &&
      shelf.scope === "global" &&
      shelf.visibility === "private" &&
      normalizedIdentity(shelf.name) === normalized,
  );
  const shelfId =
    existing?.id ??
    (await ctx.shelves.create(user, {
      kind: "basic",
      name: shelfName,
      scope: "global",
      visibility: "private",
    }));
  shelvesByNormalizedName.set(normalized, shelfId);
  return shelfId;
}

async function importWorkData(
  ctx: AppContext,
  user: AuthUser,
  registration: PhysicalRegistrationService,
  record: GoodreadsImportRecord,
  options: GoodreadsImportOptions,
  lookupAllowed: boolean,
  onProviderLookup: () => void,
  shelvesByNormalizedName: Map<string, string>,
): Promise<{
  outcome: "matched" | "created" | "skipped";
}> {
  validateRecord(record);
  const resolved = await resolveLocalWork(
    ctx,
    registration,
    user.id,
    record,
    lookupAllowed && options.metadata,
    onProviderLookup,
  );
  if (resolved.ambiguous)
    throw new ValidationError("Book identity is ambiguous");

  let workId = resolved.match?.workId;
  let created = false;
  let manifestationId = resolved.match?.manifestationId ?? null;
  const token = sourceToken(record);

  if (!workId) {
    if (options.unmatchedHandling === "skip") return { outcome: "skipped" };
    if (!user.permissions.has(PERMISSIONS.MEDIA_REFERENCE_CREATE))
      return { outcome: "skipped" };

    if (options.unmatchedHandling === "physical") {
      if (!user.permissions.has(PERMISSIONS.MEDIA_PHYSICAL_MANAGE))
        return { outcome: "skipped" };
      const result = await registration.register(
        user.id,
        {
          copyId: stableUuid(`${user.id}:${token}:copy:0`),
          reference: {
            title: record.title,
            authors: options.metadata ? record.authors : [],
          },
          copy: {
            format: options.metadata ? record.binding : null,
          },
        },
        { reference: true, edition: false },
      );
      workId = result.book.id;
      created = result.created;
    } else {
      workId = await ctx.books.createBook({
        title: record.title,
        authors: options.metadata ? record.authors : [],
      });
      created = true;
    }
    manifestationId = await manifestationForWork(ctx, workId);
  }

  await ctx.libraryMembership.ensureWorkMembership(user.id, "book", workId);
  const book = await ctx.books.getBook(workId);

  if (options.metadata) {
    const isbn = importedIsbn(record);
    const canUpdateMetadata = user.permissions.has(PERMISSIONS.BOOKS_WRITE);
    const shouldAttachIsbn = created || resolved.match?.byIdentifier;
    if (canUpdateMetadata || created) {
      const targetManifestation =
        manifestationId ?? (await manifestationForWork(ctx, workId));
      if (targetManifestation) {
        await ctx.books.applyIngestedMetadata(workId, {
          merged: {
            title: record.title,
            authors: record.authors,
            ...(isbn && shouldAttachIsbn ? { isbn13: isbn } : {}),
          },
          manifestationId: targetManifestation,
        });
        if (!manifestationId) manifestationId = targetManifestation;
      }
    }
  }

  await storeGoodreadsIdentity(
    ctx,
    workId,
    record,
    options.metadata,
    manifestationId,
  );

  if (options.ratingsReviews) {
    if (record.rating !== null) {
      const existingRating = await ctx.userState.getRating(
        user.id,
        "book",
        workId,
      );
      if (existingRating === null || options.updateExistingPersonalData)
        await ctx.userState.setRating(user.id, "book", workId, record.rating);
    }

    const existingReview = await ctx.reviews.getReview(user.id, workId);
    const hasImportedReview = Boolean(record.review);
    const canWriteReview =
      !existingReview || options.updateExistingPersonalData;
    if (canWriteReview && (hasImportedReview || record.rating !== null)) {
      const finalRating =
        record.rating === null
          ? existingReview?.finalRating
          : record.rating * 2;
      const reviewContext = {
        userId: user.id,
        bookId: workId,
        bookTitle: book.title,
        bookSlug: book.slug,
      };
      if (finalRating !== null && finalRating !== undefined) {
        await ctx.reviews.saveRating(reviewContext, {
          finalRating,
          review: record.review ?? existingReview?.review ?? null,
        });
      } else if (hasImportedReview) {
        await ctx.reviews.saveDraft(reviewContext, {
          review: record.review,
        });
      }
    }
  }

  if (options.readingHistory) {
    const previousHistory = await ctx.readingHistory.getHistory(
      user.id,
      "book",
      workId,
    );
    const preserveCurrent =
      Boolean(previousHistory.record) && !options.updateExistingPersonalData;
    const importedOccurrences: Array<{
      recordId: string;
      input: {
        status: "reading" | "completed";
        startedAt?: string;
        completedAt?: string;
      };
    }> = [];
    const count =
      record.readCount !== null
        ? record.readCount
        : record.exclusiveShelf?.toLowerCase() === "read"
          ? 1
          : 0;
    const occurrenceCount =
      count === 0 && record.exclusiveShelf?.toLowerCase() === "read"
        ? 1
        : count;
    for (let index = 0; index < occurrenceCount; index++) {
      importedOccurrences.push({
        recordId: `${token}:read:${index}`,
        input: {
          status: "completed",
          ...(index === occurrenceCount - 1 && record.dateRead
            ? { completedAt: dateAtNoonUtc(record.dateRead) }
            : {}),
        },
      });
    }
    if (record.exclusiveShelf?.toLowerCase() === "currently-reading") {
      importedOccurrences.push({
        recordId: `${token}:current`,
        input: { status: "reading" },
      });
    }
    if (importedOccurrences.length) {
      await ctx.readingHistory.createSourceOccurrences(
        user.id,
        { workType: "book", workId },
        GOODREADS_SOURCE_TYPE,
        importedOccurrences,
        preserveCurrent,
      );
    }

    if (
      record.exclusiveShelf?.toLowerCase() === "to-read" &&
      (!previousHistory.record || options.updateExistingPersonalData)
    )
      await ctx.readingHistory.setStatus(
        user.id,
        { workType: "book", workId },
        "to_read",
      );
  }

  if (options.shelves) {
    for (const shelfName of record.customShelves) {
      const shelfId = await ensurePrivateShelf(
        ctx,
        user,
        shelfName,
        shelvesByNormalizedName,
      );
      await ctx.shelves.addItem(user, shelfId, "book", workId);
    }
  }

  if (options.journalNotes && record.privateNotes) {
    const sourceRecordId = `${token}:private-note`;
    const existing = await ctx.db.query.journalEntries.findFirst({
      where: and(
        eq(schema.journalEntries.userId, user.id),
        eq(schema.journalEntries.sourceType, GOODREADS_SOURCE_TYPE),
        eq(schema.journalEntries.sourceRecordId, sourceRecordId),
      ),
    });
    if (!existing) {
      await ctx.readingJournal.create(
        user.id,
        { workType: "book", workId },
        {
          kind: "note",
          content: record.privateNotes,
          mappingQuality: "independent",
        },
        { type: GOODREADS_SOURCE_TYPE, recordId: sourceRecordId },
      );
    } else if (options.updateExistingPersonalData) {
      await ctx.readingJournal.update(
        user.id,
        { workType: "book", workId },
        existing.id,
        { content: record.privateNotes },
      );
    }
  }

  if (options.physicalOwnership && (record.ownedCopies ?? 0) > 0) {
    if (!user.permissions.has(PERMISSIONS.MEDIA_PHYSICAL_MANAGE))
      throw new ForbiddenError("Physical ownership permission was revoked");
    const count = record.ownedCopies!;
    for (let copyIndex = 0; copyIndex < count; copyIndex++) {
      await registration.register(
        user.id,
        {
          copyId: stableUuid(`${user.id}:${token}:copy:${copyIndex}`),
          workId,
          copy: {
            manifestationId,
            format: options.metadata ? record.binding : null,
          },
        },
        { reference: false, edition: false },
      );
    }
  }

  return {
    outcome: resolved.match ? "matched" : "created",
  };
}

export async function runGoodreadsImport(
  ctx: AppContext,
  input: {
    jobId: string;
    userId: string;
    records: unknown;
    options: unknown;
    signal: AbortSignal;
  },
): Promise<TaskImportResultSummary> {
  const records = goodreadsImportRecordSchema.array().parse(input.records);
  const options = goodreadsImportOptionsSchema.parse(input.options);
  const user = await importedUser(ctx, input.userId);
  if (!user.permissions.has(PERMISSIONS.MEDIA_IMPORT_COLLECTION))
    throw new ForbiddenError("Collection import permission was revoked");
  if (
    options.unmatchedHandling !== "skip" &&
    !user.permissions.has(PERMISSIONS.MEDIA_REFERENCE_CREATE)
  )
    throw new ForbiddenError("Reference creation permission was revoked");
  if (
    (options.physicalOwnership || options.unmatchedHandling === "physical") &&
    !user.permissions.has(PERMISSIONS.MEDIA_PHYSICAL_MANAGE)
  )
    throw new ForbiddenError("Physical management permission was revoked");
  const registration = new PhysicalRegistrationService(
    ctx.db,
    ctx.books,
    ctx.physicalHoldings,
    ctx.metadata,
  );
  const shelvesByNormalizedName = new Map<string, string>();
  const counters: ImportCounters = {
    processed: 0,
    matched: 0,
    created: 0,
    skipped: 0,
    failed: 0,
    failedRows: [],
    skippedRows: [],
  };
  let sourceLookups = 0;

  for (let start = 0; start < records.length; start += IMPORT_BATCH_SIZE) {
    input.signal.throwIfAborted();
    const batch = records.slice(start, start + IMPORT_BATCH_SIZE);
    for (const record of batch) {
      input.signal.throwIfAborted();
      counters.processed++;
      try {
        const result = await importWorkData(
          ctx,
          user,
          registration,
          record,
          options,
          sourceLookups < MAX_SOURCE_LOOKUPS,
          () => {
            sourceLookups++;
          },
          shelvesByNormalizedName,
        );
        if (result.outcome === "matched") counters.matched++;
        else if (result.outcome === "created") counters.created++;
        else {
          counters.skipped++;
          if (counters.skippedRows.length < 10)
            counters.skippedRows.push(record.rowNumber);
        }
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        counters.failed++;
        if (counters.failedRows.length < 10)
          counters.failedRows.push(record.rowNumber);
      }
    }
    await ctx.jobs.updateStatus(input.jobId, "running", {
      progress: Math.round((counters.processed / records.length) * 100),
    });
  }

  return {
    processed: counters.processed,
    matched: counters.matched,
    created: counters.created,
    skipped: counters.skipped,
    failed: counters.failed,
    skippedRows: counters.skippedRows,
    failedRows: counters.failedRows,
  };
}

export async function deleteExpiredGoodreadsImports(
  ctx: AppContext,
): Promise<void> {
  await ctx.db.$client.query(
    "DELETE FROM goodreads_import_staging WHERE created_at < now() - interval '24 hours'",
  );
}
