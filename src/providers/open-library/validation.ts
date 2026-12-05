import { z } from "zod";

const strings = z.array(z.string()).nullish();
const text = z
  .union([
    z.string(),
    z.object({ type: z.string().optional(), value: z.string().optional() }),
  ])
  .nullish();
const publication = z
  .object({
    key: z.string().nullish(),
    title: z.string().nullish(),
    subtitle: z.string().nullish(),
    description: text,
    notes: text,
    subjects: strings,
    genres: strings,
    publishers: strings,
    isbn_10: strings,
    isbn_13: strings,
    isbn: strings,
    language: strings,
    languages: z.array(z.object({ key: z.string().optional() })).nullish(),
    number_of_pages: z.number().nullish(),
    covers: z.array(z.number()).nullish(),
    publish_date: z.string().nullish(),
    physical_format: z.string().nullish(),
  })
  .passthrough();
export const openLibraryRecordsSchema = z
  .object({
    edition: publication.optional(),
    work: publication.optional(),
    searchEdition: publication.optional(),
    searchDoc: z
      .object({
        title: z.string().optional(),
        author_name: strings,
        subject: strings,
        publisher: strings,
        publish_date: strings,
        isbn: strings,
      })
      .passthrough()
      .optional(),
    authorNames: strings,
  })
  .passthrough();
