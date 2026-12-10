import { z } from "zod";
import {
  readingPositionAnchorSchema,
  readingPositionMappingQualitySchema,
  type ReadingPositionAnchor,
  type ReadingPositionMappingQuality,
} from "./reading-position.js";

export const readingJournalEntryKinds = ["note", "quote", "highlight"] as const;
export const readingJournalEntryKindSchema = z.enum(readingJournalEntryKinds);
export type ReadingJournalEntryKind = z.infer<
  typeof readingJournalEntryKindSchema
>;

export const readingJournalEntryCreateSchema = z.object({
  kind: readingJournalEntryKindSchema,
  content: z.string().trim().min(1).max(20000),
  note: z.string().max(10000).optional().nullable(),
  occurrenceId: z.uuid().optional().nullable(),
  manifestationId: z.uuid().optional().nullable(),
  representationId: z.uuid().optional().nullable(),
  location: readingPositionAnchorSchema.optional().nullable(),
  mappingQuality: readingPositionMappingQualitySchema.default("independent"),
});

export const readingJournalEntryUpdateSchema = readingJournalEntryCreateSchema
  .partial()
  .refine(
    (input) => Object.keys(input).length > 0,
    "At least one field must be updated",
  );

export type ReadingJournalEntryCreate = z.infer<
  typeof readingJournalEntryCreateSchema
>;
export type ReadingJournalEntryUpdate = z.infer<
  typeof readingJournalEntryUpdateSchema
>;

export interface ReadingJournalEntryPublic {
  id: string;
  kind: ReadingJournalEntryKind;
  content: string;
  note: string | null;
  occurrenceId: string | null;
  manifestationId: string | null;
  representationId: string | null;
  location: ReadingPositionAnchor | null;
  mappingQuality: ReadingPositionMappingQuality;
  sourceType: string;
  createdAt: string;
  updatedAt: string;
}
