/**
 * Reader typography contracts — shared between client, server, and worker.
 *
 * Typography preferences live at two levels:
 *
 *   1. Per-user global defaults (`user_reader_preferences.typography`)
 *   2. Per-user, per-work overrides (`user_work_reader_preferences.preferences`)
 *
 * Both are JSONB blobs with an explicit version field (`v`) so the schema can
 * evolve without a migration.  The authoritative Zod schemas are in
 * `src/shared/fonts.ts`; this module re-exports them under stable names for
 * consumers that only care about typography (not fonts generally).
 */

export {
  readerTypographyPreferencesV1Schema,
  DEFAULT_READER_TYPOGRAPHY_V1,
  workReaderPreferencesV1Schema,
  DEFAULT_WORK_READER_PREFERENCES_V1,
  readerFontModeSchema,
  type ReaderTypographyPreferencesV1,
  type WorkReaderPreferencesV1,
  type ReaderFontMode,
} from "./fonts.js";
