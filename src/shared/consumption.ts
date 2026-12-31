import { z } from "zod";
import {
  canonicalLocatorSchema,
  mappingQualitySchema,
  nativeLocatorProvenanceSchema,
} from "./locator/index.js";

/** 3-level personal content visibility model (orthogonal to federation). */
export const contentVisibilityLevels = ["private", "followers", "app"] as const;
export const contentVisibilitySchema = z.enum(contentVisibilityLevels);
export type ContentVisibility = z.infer<typeof contentVisibilitySchema>;

export const defaultVisibilityPreferencesSchema = z.object({
  note: contentVisibilitySchema.default("private"),
  bookmark: contentVisibilitySchema.default("private"),
  highlight: contentVisibilitySchema.default("private"),
  annotation: contentVisibilitySchema.default("private"),
  quote: contentVisibilitySchema.default("private"),
  rating: contentVisibilitySchema.default("app"),
  review: contentVisibilitySchema.default("app"),
  history: contentVisibilitySchema.default("private"),
});

export type DefaultVisibilityPreferences = z.infer<
  typeof defaultVisibilityPreferencesSchema
>;

export const DEFAULT_VISIBILITY_PREFERENCES: DefaultVisibilityPreferences = {
  note: "private",
  bookmark: "private",
  highlight: "private",
  annotation: "private",
  quote: "private",
  rating: "app",
  review: "app",
  history: "private",
};

export const contentEquivalenceKinds = [
  "unabridged_same_text",
  "abridged",
  "translation",
  "revised_edition",
  "adaptation",
  "unrelated",
] as const;
export const contentEquivalenceSchema = z.enum(contentEquivalenceKinds);
export type ContentEquivalence = z.infer<typeof contentEquivalenceSchema>;

export const consumptionMediaTypes = [
  "books",
  "comics",
  "audiobooks",
  "movies",
  "tv",
  "music",
  "podcasts",
  "live_tv",
] as const;
export const consumptionMediaTypeSchema = z.enum(consumptionMediaTypes);
export type ConsumptionMediaType = z.infer<typeof consumptionMediaTypeSchema>;

export const workConsumptionStatuses = [
  "planned",
  "in_progress",
  "paused",
  "completed",
  "abandoned",
] as const;
export const workConsumptionStatusSchema = z.enum(workConsumptionStatuses);
export type WorkConsumptionStatus = z.infer<typeof workConsumptionStatusSchema>;

export const occurrenceStatuses = [
  "in_progress",
  "paused",
  "completed",
  "abandoned",
] as const;
export const occurrenceStatusSchema = z.enum(occurrenceStatuses);
export type OccurrenceStatus = z.infer<typeof occurrenceStatusSchema>;

export const recordProvenances = [
  "observed",
  "imported",
  "manual",
  "corrected",
] as const;
export const recordProvenanceSchema = z.enum(recordProvenances);
export type RecordProvenance = z.infer<typeof recordProvenanceSchema>;

export const sessionStatuses = [
  "pending",
  "qualified",
  "ended",
  "manual",
] as const;
export const sessionStatusSchema = z.enum(sessionStatuses);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

export const intervalPrecisions = [
  "exact_intervals",
  "aggregate_only",
  "unknown",
] as const;
export const intervalPrecisionSchema = z.enum(intervalPrecisions);
export type IntervalPrecision = z.infer<typeof intervalPrecisionSchema>;

/**
 * Sanitized historical Work snapshot stored on personal records so users retain
 * access to their own history/journal/reviews after access revocation or deletion
 * WITHOUT exposing file paths, file IDs, or restricted stream URLs.
 */
export const workSnapshotSchema = z.object({
  snapshotVersion: z.literal(1).default(1),
  title: z.string(),
  subtitle: z.string().nullable().optional(),
  mediaType: z.string(),
  workType: z.string(),
  workId: z.string(),
  creators: z
    .array(
      z.object({
        role: z.string(),
        name: z.string(),
        peopleId: z.string().nullable().optional(),
      }),
    )
    .default([]),
  releaseYear: z.number().int().nullable().optional(),
  identifiers: z.record(z.string(), z.string()).optional(),
});
export type WorkSnapshot = z.infer<typeof workSnapshotSchema>;

export const progressUpdateInputSchema = z.object({
  workType: z.string().min(1).max(64),
  workId: z.string().min(1).max(128),
  representationId: z.uuid().nullable().optional(),
  locator: canonicalLocatorSchema,
  nativeProvenance: nativeLocatorProvenanceSchema.optional(),
  mappingQuality: mappingQualitySchema.default("exact"),
  clientUpdatedAt: z.string().datetime({ offset: true }).optional(),
  expectedVersion: z.number().int().min(1).optional(),
  deviceId: z.uuid().optional(),
  clientId: z.string().min(1).max(128).optional(),
  sourceType: z.string().min(1).max(64).default("feylore"),
  sourceApp: z.string().min(1).max(128).optional(),
  idempotencyKey: z.string().min(1).max(256).optional(),
  completed: z.boolean().optional(),
});
export type ProgressUpdateInput = z.infer<typeof progressUpdateInputSchema>;

export const sessionHeartbeatInputSchema = z.object({
  sessionId: z.uuid().optional(),
  mediaType: consumptionMediaTypeSchema,
  workType: z.string().min(1).max(64),
  workId: z.string().min(1).max(128),
  representationId: z.uuid().nullable().optional(),
  occurrenceId: z.uuid().nullable().optional(),
  startedAt: z.string().datetime({ offset: true }),
  endedAt: z.string().datetime({ offset: true }),
  activeSeconds: z.number().int().min(0).max(300),
  playbackSpeed: z.number().positive().max(8).default(1),
  startLocator: canonicalLocatorSchema.optional(),
  endLocator: canonicalLocatorSchema.optional(),
  startContentSeconds: z.number().min(0).optional(),
  endContentSeconds: z.number().min(0).optional(),
  completedDuringSession: z.boolean().optional(),
  isSeekOrBuffer: z.boolean().optional(),
  deviceId: z.uuid().optional(),
  clientId: z.string().min(1).max(128).optional(),
  sourceApp: z.string().min(1).max(128).optional(),
  idempotencyKey: z.string().min(1).max(256).optional(),
});
export type SessionHeartbeatInput = z.infer<typeof sessionHeartbeatInputSchema>;

export const manualSessionInputSchema = z.object({
  mediaType: consumptionMediaTypeSchema,
  workType: z.string().min(1).max(64),
  workId: z.string().min(1).max(128),
  representationId: z.uuid().nullable().optional(),
  occurrenceId: z.uuid().nullable().optional(),
  startedAt: z.string().datetime({ offset: true }),
  endedAt: z.string().datetime({ offset: true }).nullable().optional(),
  activeDurationSeconds: z.number().int().min(0).nullable().optional(),
  contentDurationConsumedSeconds: z.number().int().min(0).nullable().optional(),
  startingLocator: canonicalLocatorSchema.nullable().optional(),
  endingLocator: canonicalLocatorSchema.nullable().optional(),
  completedDuringSession: z.boolean().default(false),
  sourceApp: z.string().max(128).optional(),
  notes: z.string().max(10000).nullable().optional(),
});
export type ManualSessionInput = z.infer<typeof manualSessionInputSchema>;

export const editSessionInputSchema = z.object({
  startedAt: z.string().datetime({ offset: true }).optional(),
  endedAt: z.string().datetime({ offset: true }).nullable().optional(),
  activeDurationSeconds: z.number().int().min(0).nullable().optional(),
  contentDurationConsumedSeconds: z.number().int().min(0).nullable().optional(),
  startingLocator: canonicalLocatorSchema.nullable().optional(),
  endingLocator: canonicalLocatorSchema.nullable().optional(),
  occurrenceId: z.uuid().nullable().optional(),
  sourceApp: z.string().max(128).nullable().optional(),
  notes: z.string().max(10000).nullable().optional(),
});
export type EditSessionInput = z.infer<typeof editSessionInputSchema>;

/**
 * Overlap-honest duration summary distinguishing exact interval unions from
 * aggregate/unknown records where exact overlap cannot be proven.
 */
export interface OverlapSafeDurationSummary {
  /** Sum of all active durations (may double-count overlapping sessions). */
  rawActiveSeconds: number;
  /** Exact union of overlapping intervals with `exact_intervals` precision. */
  exactUnionSeconds: number;
  /** Honest lower bound for total unique active time. */
  uniqueActiveSecondsMin: number;
  /** Honest upper bound for total unique active time. */
  uniqueActiveSecondsMax: number;
  /** True when overlapping aggregate/unknown sessions prevent exact deduplication. */
  hasUncertainOverlap: boolean;
  /** Count of sessions whose duration is genuinely unknown (null). */
  unknownDurationSessionCount: number;
}
