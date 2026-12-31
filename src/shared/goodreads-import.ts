import { z } from "zod";

export const goodreadsImportOptionsSchema = z
  .object({
    metadata: z.boolean().default(true),
    ratingsReviews: z.boolean().default(true),
    readingHistory: z.boolean().default(true),
    shelves: z.boolean().default(true),
    journalNotes: z.boolean().default(true),
    physicalOwnership: z.boolean().default(false),
    updateExistingPersonalData: z.boolean().default(false),
    unmatchedHandling: z
      .enum(["reference", "physical", "skip"])
      .default("reference"),
  })
  .strict();

export type GoodreadsImportOptions = z.infer<
  typeof goodreadsImportOptionsSchema
>;

export const goodreadsImportRecordSchema = z.object({
  rowNumber: z.number().int().positive(),
  goodreadsId: z.string().nullable(),
  title: z.string(),
  authors: z.array(z.string()),
  isbn10: z.string().nullable(),
  isbn13: z.string().nullable(),
  publisher: z.string().nullable(),
  binding: z.string().nullable(),
  pages: z.number().int().nullable(),
  publicationYear: z.number().int().nullable(),
  originalPublicationYear: z.number().int().nullable(),
  rating: z.number().min(1).max(5).nullable(),
  review: z.string().nullable(),
  privateNotes: z.string().nullable(),
  dateRead: z.string().date().nullable(),
  dateAdded: z.string().date().nullable(),
  exclusiveShelf: z.string().nullable(),
  customShelves: z.array(z.string()),
  readCount: z.number().int().nonnegative().nullable(),
  ownedCopies: z.number().int().nonnegative().nullable(),
});

export type GoodreadsImportRecord = z.infer<typeof goodreadsImportRecordSchema>;
