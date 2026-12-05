import { z } from "zod";

const named = z.object({ name: z.string().nullish() }).passthrough();
const edition = z
  .object({
    id: z.number().optional(),
    isbn_10: z.string().nullish(),
    isbn_13: z.string().nullish(),
    pages: z.number().nullish(),
    release_date: z.string().nullish(),
    physical_format: z.string().nullish(),
    publisher: named.nullish(),
    language: z.object({ language: z.string().nullish() }).nullish(),
  })
  .passthrough();
const book = z
  .object({
    id: z.number().optional(),
    title: z.string().nullish(),
    subtitle: z.string().nullish(),
    description: z.string().nullish(),
    release_date: z.string().nullish(),
    pages: z.number().nullish(),
    rating: z.union([z.number(), z.string()]).nullish(),
    slug: z.string().nullish(),
    cached_image: z
      .union([z.string(), z.object({ url: z.string().optional() })])
      .nullish(),
    cached_tags: z.record(z.string(), z.json()).nullish(),
    contributions: z.array(z.object({ author: named.nullish() })).nullish(),
    book_series: z
      .array(
        z.object({ position: z.number().nullish(), series: named.nullish() }),
      )
      .nullish(),
    editions: z.array(edition).nullish(),
  })
  .passthrough();

export const hardcoverRecordsSchema = z.object({
  book,
  editions: z.array(edition),
});
