import { z } from "zod";
import { slugStatusSchema } from "./media-identity.js";
import { mediaAvailabilitySchema } from "./settings.js";
import {
  locatorTextSchema,
  readingLocatorSchema,
  type LocatorText,
  type ReadingLocator,
} from "./reading-progress.js";
import type { ReadingStatus } from "./reading-history.js";

export {
  locatorTextSchema,
  readingLocatorSchema,
  type LocatorText,
  type ReadingLocator,
};

export { readingProgressUpdateSchema as progressUpdateSchema } from "./reading-progress.js";

export const BOOK_IMPORT_FILE_LIMIT = 10;
export const bulkBookMetadataFetchSchema = z.object({
  refreshCache: z.boolean().optional(),
  bookRefs: z.array(z.string().min(1).max(250)).min(1).max(100),
});

export const bookImportSchema = z.object({
  targetLibraryId: z.uuid().optional(),
  fileIds: z.array(z.string().uuid()).min(1).max(BOOK_IMPORT_FILE_LIMIT),
});

export const BOOK_SORT_FIELDS = [
  "title",
  "addedAt",
  "updatedAt",
  "author",
] as const;

export type BookSortField = (typeof BOOK_SORT_FIELDS)[number];

export const BOOK_READING_STATUS_FILTER = [
  "to_read",
  "reading",
  "paused",
  "finished",
  "abandoned",
] as const;

export const bookListQuerySchema = z.object({
  q: z.string().optional(),
  author: z.string().optional(),
  series: z.string().uuid().optional(),
  genre: z.string().optional(),
  readingStatus: z.enum(BOOK_READING_STATUS_FILTER).optional(),
  favorite: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  physicalOwned: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  physicalWithoutDigital: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  availability: mediaAvailabilitySchema.optional(),
  physicalFormat: z.string().trim().min(1).max(80).optional(),
  physicalLocation: z.string().trim().min(1).max(120).optional(),
  onLoan: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  signed: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  view: z.enum(["all", "continue", "recent"]).optional(),
  sort: z.enum(BOOK_SORT_FIELDS).optional(),
  order: z.enum(["asc", "desc"]).default("asc"),
  cursor: z
    .string()
    .regex(/^\d+$/, "Cursor must be a non-negative integer offset")
    .optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const seriesListQuerySchema = z.object({
  q: z.string().optional(),
  status: z
    .enum(["all", "in_progress", "completed", "unread", "favorites", "tracked"])
    .default("all"),
  sort: z.enum(["name", "bookCount", "progress"]).default("name"),
  order: z.enum(["asc", "desc"]).default("asc"),
  cursor: z
    .string()
    .regex(/^\d+$/, "Cursor must be a non-negative integer offset")
    .optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});

export const seriesUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(4000).nullable().optional(),
});

export const trackUpdateSchema = z.object({
  tracked: z.boolean(),
});

export const editionPatchSchema = z.object({
  label: z.string().trim().max(200).nullable().optional(),
  expressionId: z.string().uuid().optional(),
  expressionLabel: z.string().trim().max(200).optional(),
  title: z.string().trim().max(300).nullable().optional(),
  subtitle: z.string().trim().max(300).nullable().optional(),
  publisher: z.string().trim().max(200).nullable().optional(),
  publicationDate: z.string().trim().max(64).nullable().optional(),
  language: z.string().trim().max(32).nullable().optional(),
  editionStatement: z.string().trim().max(200).nullable().optional(),
  physicalFormat: z.string().trim().max(80).nullable().optional(),
  pageCount: z.coerce
    .number()
    .int()
    .positive()
    .max(100000)
    .nullable()
    .optional(),
  coverFileId: z.string().uuid().nullable().optional(),
  identifiers: z
    .array(
      z.object({
        type: z.string().trim().min(1).max(40),
        value: z.string().trim().min(1).max(128),
      }),
    )
    .max(32)
    .optional(),
  contributors: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        role: z.string().trim().min(1).max(64),
        peopleId: z.string().min(1).max(16).nullable().optional(),
      }),
    )
    .max(32)
    .optional(),
});

export const representationRemoveSchema = z.object({
  deleteUnderlyingFiles: z.boolean().default(false),
});

export const genresListQuerySchema = z.object({
  q: z.string().optional(),
  sort: z.enum(["name", "count"]).default("count"),
  order: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(100000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(48),
});

export type BookListQuery = z.infer<typeof bookListQuerySchema>;

export const createBookSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
  description: z.string().optional(),
  authors: z.array(z.string().min(1)).optional(),
  genres: z.array(z.string().min(1)).optional(),
});

export const updateBookSchema = createBookSchema.partial();

export const setAuthorsSchema = z.object({
  authors: z.array(z.string().min(1)),
});

export const setGenresSchema = z.object({
  genres: z.array(z.string().min(1)),
});

export const setSeriesSchema = z.object({
  seriesId: z.string().uuid().nullable(),
  position: z.number().int().positive().optional(),
});

export const fieldOverrideSchema = z.object({
  field: z.string().min(1),
  value: z.unknown(),
  sourceKey: z.string().min(1).optional(),
});

export const updateBookMetadataFieldsSchema = z.object({
  fields: z.record(z.string(), z.unknown()),
});

export const ratingUpdateSchema = z.object({
  rating: z.number().int().min(1).max(5).nullable(),
});

export const favoriteUpdateSchema = z.object({
  favorite: z.boolean(),
});

export const bookmarkCreateSchema = z.object({
  label: z.string().optional(),
  locator: readingLocatorSchema,
  representationId: z.string().uuid().optional(),
});

export const annotationCreateSchema = z.object({
  locator: readingLocatorSchema,
  highlightText: z.string().optional(),
  note: z.string().optional(),
  color: z.string().optional(),
  representationId: z.string().uuid().optional(),
});

export const annotationUpdateSchema = annotationCreateSchema.partial();

export const relationshipCreateSchema = z.object({
  targetType: z.string().min(1),
  targetId: z.string().min(1),
  relationshipType: z.string().min(1),
});

export interface BookPublic {
  id: string;
  slug: string;
  slugStatus: z.infer<typeof slugStatusSchema>;
  title: string;
  subtitle: string | null;
  description: string | null;
  coverFileId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookAuthorPublic {
  id: string;
  name: string;
  sortOrder: number;
  peopleId: string | null;
  peopleSlug: string | null;
}

export interface BookSeriesPublic {
  id: string;
  name: string;
  position: number | null;
}

export interface BookListItem extends BookPublic {
  authors: string[];
  genres: string[];
  series: BookSeriesPublic | null;
  favorite: boolean;
  rating: number | null;
  progress: ReadingLocator | null;
  readingStatus?: ReadingStatus | null;
  addedAt: string | null;
  representationFormats: string[];
  hasAccessibleDigital?: boolean;
  hasPhysicalCopy?: boolean;
  hasUnavailableRepresentation?: boolean;
}

export interface BookMetadataField {
  id: string;
  label: string;
  value: string;
  group: string;
  prominence: "primary" | "secondary";
  provenance?: {
    sourceKey: string;
    sourceCategory: string;
    origin: string;
    sourceLabel?: string;
  } | null;
}

export interface BookCustomField {
  key: string;
  displayName: string;
  type: string;
  value: unknown;
  displayValue: string | null;
}

export interface SeriesMemberReadingState {
  progress: ReadingLocator | null;
  finished: boolean;
}

export interface SeriesMember {
  work: BookListItem;
  position: number | null;
  current: boolean;
  readingState?: SeriesMemberReadingState;
}

export interface BookSeriesActionBook {
  id: string;
  slug: string;
  title: string;
  coverFileId: string | null;
  position: number | null;
  progressPercent: number | null;
  canReadInApp: boolean;
}

export interface BookSeriesSummary {
  id: string;
  name: string;
  description: string | null;
  authors: Array<{ name: string; peopleSlug: string | null }>;
  /** Up to 5 bounded cover file IDs in series reading order for fanned/stacked cover artwork. */
  coverFileIds: string[];
  /** Total known books registered in this series in the instance catalog. */
  knownBooksCount: number;
  /** Books accessible to the viewer (digital membership or physical holding). */
  accessibleBooksCount: number;
  /** Books with physical ownership or digital access owned by viewer. */
  ownedBooksCount: number;
  completedBooksCount: number;
  readingBooksCount: number;
  completionPercent: number;
  favorite: boolean;
  tracked: boolean;
  continueBook: BookSeriesActionBook | null;
  nextBook: BookSeriesActionBook | null;
}

export interface BookSeriesDetail extends BookSeriesSummary {
  genres: string[];
  publishers: string[];
  publicationSpan: { startYear: number | null; endYear: number | null };
  totalPages: number | null;
  formats: string[];
  languages: string[];
  averagePersonalRating: number | null;
  customFields: BookCustomField[];
  members: SeriesMember[];
  membersPage?: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    nextCursor: string | null;
    prevCursor: string | null;
  };
}

export interface BookGenreSummary {
  name: string;
  bookCount: number;
  coverFileIds: string[];
}

export interface JournalSummaryItem {
  kind: "bookmark" | "annotation";
  id: string;
  label?: string;
  highlightText?: string;
  note?: string;
  locator: ReadingLocator;
  representationId?: string | null;
}

export interface BookJournalSummary {
  bookmarkCount: number;
  annotationCount: number;
  /** Interim UI approximation only — not a domain field. */
  quoteCountApprox?: number;
  journalEntryCount: number;
  recent: JournalSummaryItem[];
}

export interface BookReadingStateDetail {
  progress: ReadingLocator | null;
  progressRepresentationId: string | null;
  progressUpdatedAt: string | null;
  status: ReadingStatus | null;
  activeRepresentationLabel: string | null;
  finished: boolean;
  started: boolean;
  canContinueInReader: boolean;
  readerTargetRepresentationId: string | null;
}

export interface RepresentationCapabilities {
  epubVersion?: string;
  mediaOverlays?: boolean;
  layout?: "fixed" | "reflowable";
}

export interface EpubTechnicalSummary {
  epubVersion?: string;
  mediaOverlays?: boolean;
  layout?: "fixed" | "reflowable";
  language?: string;
  readingDirection?: string;
  hasNavigation?: boolean;
  validationStatus?: string;
  accessibility?: string;
  drmStatus?: string;
  fileSize?: number;
  checksum?: string;
  mediaType?: string | null;
  pageCount?: number;
  durationSeconds?: number;
  pdfVersion?: string;
  imageCount?: number;
  inAppReaderSupported?: boolean;
  mediaOverlaysSupported?: boolean;
  downloadOnlyReason?: string;
}

export interface BookRepresentationFileDetail {
  id: string;
  displayName?: string;
  mediaType: string | null;
  size: number;
  role: string | null;
  checksum?: string | null;
  missingAt?: string | null;
  customFields?: BookCustomField[];
  /** Storage-read authorized fields only (never returned to standard members/kids). */
  storageLocationName?: string;
  storageKind?: string;
  storageReadOnly?: boolean;
  relativePath?: string;
}

export interface BookRepresentationDetail {
  id: string;
  manifestationId: string | null;
  format: string;
  domainModule: string;
  status?: "active" | "superseded" | "removed";
  unavailableAt: string | null;
  removedAt?: string | null;
  replacedByRepresentationId?: string | null;
  historicalSnapshot?: {
    format: string;
    manifestationId: string | null;
    displayName?: string | null;
    mediaType?: string | null;
    size?: number | null;
    checksum?: string | null;
    retiredAt: string;
    reason: "removed" | "replaced";
  } | null;
  createdAt: string;
  updatedAt: string;
  capabilities?: RepresentationCapabilities;
  technical?: EpubTechnicalSummary;
  files: BookRepresentationFileDetail[];
}

export interface BookRelationshipDetail {
  id: string;
  targetType: string;
  targetId: string;
  relationshipType: string;
  createdAt?: string;
  targetTitle?: string;
  targetSlug?: string;
  targetHref?: string;
  targetCoverFileId?: string | null;
  targetCreators?: string[];
  targetNarrators?: string[];
  targetDurationSeconds?: number | null;
  targetHasAccessibleMedia?: boolean;
}

export interface PhysicalHoldingPublic {
  id: string;
  workType: "book";
  workId: string;
  manifestationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PhysicalCopyLoanPublic {
  id: string;
  borrowerName: string;
  borrowerUserId: string | null;
  lentAt: string;
  expectedReturnAt: string | null;
  returnedAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PhysicalCopyPublic {
  id: string;
  holdingId: string;
  manifestationId: string | null;
  format: string | null;
  edition: string | null;
  location: string | null;
  condition: string | null;
  isSigned: boolean;
  signer: string | null;
  copyNumber: number | null;
  printing: string | null;
  variantDescription: string | null;
  gradingAuthority: string | null;
  grade: string | null;
  slabCertNumber: string | null;
  acquiredFrom: string | null;
  acquiredAt: string | null;
  purchasePriceCents: number | null;
  notes: string | null;
  activeLoan: PhysicalCopyLoanPublic | null;
  createdAt: string;
  updatedAt: string;
}

export const physicalHoldingCreateSchema = z.object({
  manifestationId: z.string().uuid().optional(),
});

export const physicalHoldingIdentifySchema = z.object({
  manifestationId: z.string().uuid(),
});

export const physicalHoldingIsbnSchema = z.object({
  isbn: z.string().trim().min(1).max(32),
});

export const physicalHoldingsQuerySchema = z.object({
  withoutDigital: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
});

export interface BookDeletionPreview {
  representations: number;
  files: number;
  manifestations: number;
  physicalHoldings: {
    holdings: number;
    users: number;
  };
  journal: {
    bookmarks: number;
    annotations: number;
  };
  reviews: number;
  relationships: number;
}

export interface ResolvedEditionFieldDto<T = string | number | null> {
  value: T | null;
  source: "explicit" | "inherited" | "missing";
  inheritedFrom?: "expression" | "work";
}

export interface BookManifestationDetail {
  id: string;
  expressionId: string;
  expressionLabel?: string | null;
  label: string | null;
  externalIdType: string | null;
  externalId: string | null;
  coverFileId?: string | null;
  resolvedCoverFileId?: string | null;
  coverSource?: "explicit" | "inherited" | "missing";
  createdAt: string;
  bibliographic?: {
    title: ResolvedEditionFieldDto<string>;
    subtitle: ResolvedEditionFieldDto<string>;
    publisher: ResolvedEditionFieldDto<string>;
    publicationDate: ResolvedEditionFieldDto<string>;
    language: ResolvedEditionFieldDto<string>;
    editionStatement: ResolvedEditionFieldDto<string>;
    physicalFormat: ResolvedEditionFieldDto<string>;
    pageCount: ResolvedEditionFieldDto<number>;
  };
  identifiers?: Array<{
    id?: string;
    type: string;
    value: string;
    source: string;
  }>;
  contributors?: Array<{
    name: string;
    role: string;
    peopleId: string | null;
    peopleSlug: string | null;
    source: "explicit" | "inherited";
  }>;
  narrators?: Array<{
    name: string;
    role: string;
    peopleId: string | null;
    peopleSlug: string | null;
    source: "explicit" | "inherited";
  }>;
  customFields?: BookCustomField[];
}

export interface BookReadingAnalytics {
  totalActiveSeconds: number;
  qualifiedSessionsCount: number;
  totalSessionsCount: number;
  averageSessionSeconds: number | null;
  longestSessionSeconds: number | null;
  activeDaysCount: number;
  firstSessionAt: string | null;
  lastSessionAt: string | null;
  sessions: Array<{
    id: string;
    representationId: string;
    representationFormat: string | null;
    representationStatus: string | null;
    startedAt: string;
    endedAt: string | null;
    activeDuration: number;
    status: string;
    startProgression: number | null;
    endProgression: number | null;
  }>;
}

export interface BookDetail extends BookPublic {
  authors: BookAuthorPublic[];
  genres: string[];
  tags?: string[];
  series: BookSeriesPublic | null;
  expressions: Array<{ id: string; label: string | null; createdAt: string }>;
  manifestations: BookManifestationDetail[];
  representations: BookRepresentationDetail[];
  historicalRepresentations?: BookRepresentationDetail[];
  relationships: BookRelationshipDetail[];
  userState: {
    favorite: boolean;
    rating: number | null;
    progress: ReadingLocator | null;
    progressRepresentationId: string | null;
  };
  overrides: Record<string, unknown>;
  /** Current user's physical holding, or null when not physically owned. */
  physicalHolding: PhysicalHoldingPublic | null;
  metadataFields: BookMetadataField[];
  customFields: BookCustomField[];
  seriesBooks: SeriesMember[];
  journalSummary: BookJournalSummary;
  readingState: BookReadingStateDetail;
  readingAnalytics?: BookReadingAnalytics;
}

export interface BookBookmarkPublic {
  id: string;
  label: string | null;
  locator: ReadingLocator;
  representationId: string | null;
  createdAt: string;
}

export interface BookAnnotationPublic {
  id: string;
  locator: ReadingLocator;
  highlightText: string | null;
  note: string | null;
  color: string | null;
  representationId: string | null;
  createdAt: string;
  updatedAt: string;
}
