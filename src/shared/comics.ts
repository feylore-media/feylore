import { z } from "zod";

const comicExternalSourceSchema = z.object({
  provider: z.string().trim().min(1).max(80),
  externalId: z.string().trim().min(1).max(250).optional(),
  url: z
    .string()
    .url()
    .max(2048)
    .refine((value) => {
      const parsed = new URL(value);
      return (
        parsed.protocol === "https:" && !parsed.username && !parsed.password
      );
    }, "External publication links must use HTTPS"),
  language: z.string().trim().max(35).optional(),
  translationGroup: z.string().trim().max(250).optional(),
});

export const comicCreateSchema = z.object({
  title: z.string().trim().min(1).max(500),
  seriesTitle: z.string().trim().min(1).max(500).optional(),
  publicationKind: z
    .enum([
      "issue",
      "annual",
      "special",
      "one_shot",
      "graphic_novel",
      "trade_paperback",
      "hardcover",
      "omnibus",
      "tankobon",
      "volume",
      "chapter",
    ])
    .default("issue"),
  issueNumberText: z.string().trim().max(100).optional(),
  volumeNumber: z.string().trim().max(100).optional(),
  publisher: z.string().trim().max(300).optional(),
  imprint: z.string().trim().max(300).optional(),
  description: z.string().max(20_000).optional(),
  language: z.string().trim().max(35).optional(),
  ageRating: z.string().trim().max(80).optional(),
  readingDirection: z.enum(["inherit", "ltr", "rtl"]).default("inherit"),
  releaseDate: z.string().date().optional(),
  coverDate: z.string().date().optional(),
  isCollectedEdition: z.boolean().default(false),
  storyArcs: z.array(z.string().trim().min(1).max(300)).max(100).default([]),
  tags: z
    .array(
      z.object({
        type: z.enum(["character", "team", "location", "tag"]),
        name: z.string().trim().min(1).max(300),
      }),
    )
    .max(200)
    .default([]),
  externalSources: z.array(comicExternalSourceSchema).max(20).default([]),
});

export type ComicCreateInput = z.infer<typeof comicCreateSchema>;

export const comicListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  view: z.enum(["continue", "recent"]).optional(),
  seriesId: z.string().uuid().optional(),
  storyArcId: z.string().uuid().optional(),
  publicationKind: z
    .enum([
      "issue",
      "annual",
      "special",
      "one_shot",
      "graphic_novel",
      "trade_paperback",
      "hardcover",
      "omnibus",
      "tankobon",
      "volume",
      "chapter",
    ])
    .optional(),
  readingStatus: z.enum(["all", "unread", "read"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(42),
});

export type ComicListQuery = z.infer<typeof comicListQuerySchema>;

export const comicSeriesListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  following: z.stringbool().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(42),
});

export type ComicSeriesListQuery = z.infer<typeof comicSeriesListQuerySchema>;

export const comicStoryArcListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(42),
});

export type ComicStoryArcListQuery = z.infer<
  typeof comicStoryArcListQuerySchema
>;

export const comicMissingIssueCreateSchema = z.object({
  issueNumberText: z.string().trim().min(1).max(100),
  publicationKind: z
    .enum(["issue", "annual", "special", "one_shot", "chapter", "volume"])
    .default("issue"),
  releaseDate: z.string().date().optional(),
  source: z.string().trim().min(1).max(80).default("manual"),
});
export type ComicMissingIssueCreateInput = z.infer<
  typeof comicMissingIssueCreateSchema
>;

export interface ComicMissingIssue {
  id: string;
  seriesId: string;
  issueNumberText: string;
  publicationKind: string;
  releaseDate: string | null;
  source: string;
  createdAt: string;
  comic: { id: string; slug: string; title: string } | null;
  ownershipGap: boolean | null;
}

export interface ComicInferredGap {
  issueNumber: number;
  kind: "inferred";
}

export interface ComicStoryArcListItem {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  memberCount: number;
}

export interface ComicStoryArcDetail extends ComicStoryArcListItem {
  comics: ComicListItem[];
  page: { page: number; limit: number; total: number; totalPages: number };
}

export interface ComicSeriesListItem {
  id: string;
  slug: string;
  title: string;
  sortTitle: string;
  publisher: string | null;
  startYear: number | null;
  endYear: number | null;
  status: string;
  publicationTradition: string;
  coverFileId: string | null;
  visibleComicCount: number;
  isFollowing: boolean;
}

export interface ComicSeriesListResponse {
  data: ComicSeriesListItem[];
  page: { page: number; limit: number; total: number; totalPages: number };
}

export interface ComicSeriesDetail {
  series: ComicSeriesListItem;
  comics: ComicListItem[];
  isFollowing: boolean;
  readingSummary: {
    completedPublications: number;
    totalPublications: number;
    complete: boolean;
  };
  page: { page: number; limit: number; total: number; totalPages: number };
}

export interface ComicListItem {
  readingState?: {
    direct: boolean;
    derived: boolean;
    partial: boolean;
    sourceId: string | null;
    digital: boolean;
    physical: boolean;
    external: boolean;
  };
  correctedCoverId?: string | null;
  id: string;
  slug: string;
  title: string;
  sortTitle: string;
  publicationKind: string;
  issueNumberText: string | null;
  coverFileId: string | null;
  series: { id: string; slug: string; title: string } | null;
  representationCount: number;
  addedAt: string;
  progressUpdatedAt?: string | null;
}

export interface ComicRepresentationSummary {
  equivalentId?: string | null;
  id: string;
  format: string;
  status: string;
  pageCount: number | null;
  fileCount: number;
  manualCoverPageIndex?: number | null;
}

export interface ComicExternalSourceSummary {
  id: string;
  provider: string;
  externalId: string | null;
  url: string;
  language: string | null;
  translationGroup: string | null;
}

export interface ComicDetail extends ComicListItem {
  description: string | null;
  publisher: string | null;
  imprint: string | null;
  language: string | null;
  readingDirection: "inherit" | "ltr" | "rtl";
  effectiveReadingDirection: "ltr" | "rtl";
  genres: string[];
  isCollectedEdition: boolean;
  hasComicInfo: boolean;
  representations: ComicRepresentationSummary[];
  externalSources: ComicExternalSourceSummary[];
  creators: Array<{
    peopleId: string;
    slug: string;
    name: string;
    role: string;
  }>;
}

export const comicCollectionEntryCreateSchema = z
  .object({
    collectedComicId: z
      .string()
      .regex(/^[a-z0-9]{6}$/)
      .optional(),
    seriesTitle: z.string().trim().min(1).max(500).optional(),
    issueNumberText: z.string().trim().min(1).max(100).optional(),
    coverageType: z.enum(["full", "partial", "excerpt"]).default("full"),
    pageStart: z.number().int().min(0).optional(),
    pageEnd: z.number().int().min(0).optional(),
    notes: z.string().max(5000).optional(),
    sortOrder: z.number().int().min(0).default(0),
  })
  .superRefine((value, context) => {
    const resolved = value.collectedComicId !== undefined;
    const hasSeriesReference =
      value.seriesTitle !== undefined || value.issueNumberText !== undefined;
    if (
      (resolved && hasSeriesReference) ||
      (!resolved && (!value.seriesTitle || !value.issueNumberText))
    ) {
      context.addIssue({
        code: "custom",
        message:
          "Choose a local comic or an unresolved series and issue reference",
      });
    }
    if (
      (value.pageStart === undefined) !== (value.pageEnd === undefined) ||
      (value.pageStart !== undefined && value.pageEnd! < value.pageStart)
    ) {
      context.addIssue({
        code: "custom",
        message: "Page range must include an ordered start and end",
      });
    }
  });

export const comicPageEditSchema = z.object({
  index: z.number().int().min(0).max(99999),
  rotation: z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .optional(),
  split: z.enum(["ltr", "rtl"]).optional(),
  solo: z.boolean().optional(),
  crop: z
    .object({
      left: z.number().int().min(0).max(45),
      right: z.number().int().min(0).max(45),
      top: z.number().int().min(0).max(45),
      bottom: z.number().int().min(0).max(45),
    })
    .optional(),
});
export type ComicPageEdit = z.infer<typeof comicPageEditSchema>;
export type ComicLayout = { order?: number[]; edits?: ComicPageEdit[] };
export const comicArchiveAction = z.enum(["convert", "write", "restore"]);
export type ComicArchiveAction = z.infer<typeof comicArchiveAction>;
export const comicPageCorrectionSchema = z
  .object({
    order: z.array(z.number().int().nonnegative()).max(100000).optional(),
    edits: z.array(comicPageEditSchema).max(10000).optional(),
    contentRevision: z.string().length(64).optional(),
    excludedPageIndices: z.array(z.number().int().min(0)).max(10000),
    manualCoverPageIndex: z.number().int().min(0).nullable(),
  })
  .superRefine((value, ctx) => {
    if (
      new Set(value.excludedPageIndices).size !==
      value.excludedPageIndices.length
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["excludedPageIndices"],
        message: "Excluded page indices must be unique",
      });
    }
  });
export type ComicPageCorrectionInput = z.infer<
  typeof comicPageCorrectionSchema
>;
export type ComicCollectionEntryCreateInput = z.infer<
  typeof comicCollectionEntryCreateSchema
>;

export interface ComicCollectionEntry {
  id: string;
  collectedComicId: string | null;
  comic: Pick<
    ComicListItem,
    "id" | "slug" | "title" | "issueNumberText"
  > | null;
  seriesTitle: string | null;
  issueNumberText: string | null;
  coverageType: "full" | "partial" | "excerpt";
  pageStart: number | null;
  pageEnd: number | null;
  notes: string | null;
  sortOrder: number;
  readingCoverage: "unread" | "read" | "partial" | "unresolved";
  coverageSource: "none" | "constituent" | "collected-edition";
}
export interface ComicPullItem {
  key: string;
  kind: "publication" | "missing" | "release";
  title: string;
  href: string;
  seriesTitle: string | null;
  releaseDate: string | null;
  wishlist: boolean;
  physical: boolean;
  digital: boolean;
}
