import { z } from "zod";
import {
  readingPositionMappingQualitySchema,
  readingPositionAnchorSchema,
  type ReadingPositionPublic,
} from "./reading-position.js";

export const readingStatuses = [
  "to_read",
  "reading",
  "paused",
  "finished",
  "abandoned",
] as const;

export const readingStatusSchema = z.enum(readingStatuses);
export type ReadingStatus = z.infer<typeof readingStatusSchema>;

export const readingOccurrenceStatuses = [
  "reading",
  "paused",
  "completed",
  "abandoned",
] as const;

export const readingOccurrenceStatusSchema = z.enum(readingOccurrenceStatuses);
export type ReadingOccurrenceStatus = z.infer<
  typeof readingOccurrenceStatusSchema
>;

const optionalDate = z
  .string()
  .datetime({ offset: true })
  .nullable()
  .optional();

export const readingOccurrenceCreateSchema = z.object({
  status: readingOccurrenceStatusSchema.default("reading"),
  startedAt: optionalDate,
  completedAt: optionalDate,
  manifestationId: z.uuid().nullable().optional(),
  representationId: z.uuid().nullable().optional(),
});

export type ReadingOccurrenceCreate = z.infer<
  typeof readingOccurrenceCreateSchema
>;

export const readingStatusUpdateSchema = z.object({
  status: readingStatusSchema,
});

export const manualReadingPositionSchema = z.object({
  position: readingPositionAnchorSchema,
  sourceKey: z.string().trim().min(1).max(256).optional(),
  manifestationId: z.uuid().nullable().optional(),
  representationId: z.uuid().nullable().optional(),
  mappingQuality: readingPositionMappingQualitySchema.default("independent"),
});

export type ManualReadingPosition = z.infer<typeof manualReadingPositionSchema>;

export interface ReadingOccurrencePublic {
  id: string;
  status: ReadingOccurrenceStatus;
  startedAt: string | null;
  completedAt: string | null;
  manifestationId: string | null;
  representationId: string | null;
  sourceType: string;
  positions: ReadingPositionPublic[];
  createdAt: string;
}

export interface WorkReadingRecordPublic {
  id: string;
  status: ReadingStatus;
  currentOccurrenceId: string | null;
  completedReadCount: number;
  currentOccurrence: ReadingOccurrencePublic | null;
  updatedAt: string;
}

export interface WorkReadingHistoryPublic {
  record: WorkReadingRecordPublic | null;
  occurrences: ReadingOccurrencePublic[];
}
