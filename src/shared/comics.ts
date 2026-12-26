import { z } from "zod";

export const comicListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  seriesId: z.string().uuid().optional(),
  publicationKind: z.enum([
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
  ]).optional(),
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
  page: { page: number; limit: number; total: number; totalPages: number };
}

export interface ComicListItem {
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
}

export interface ComicRepresentationSummary {
  id: string;
  format: string;
  status: string;
  pageCount: number | null;
  fileCount: number;
}

export interface ComicDetail extends ComicListItem {
  description: string | null;
  publisher: string | null;
  imprint: string | null;
  language: string | null;
  readingDirection: "inherit" | "ltr" | "rtl";
  representations: ComicRepresentationSummary[];
}
