import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Single source of truth for CI test partitions.
 */

/** Frontend unit tests: everything under tests/web/. */
export function webUnitTestFiles(): string[] {
  return listTestFiles("tests/web").sort();
}

/**
 * Server/shared unit tests that run without PostgreSQL.
 */
export const serverUnitTestFiles = [
  "tests/mp4-chapters.test.ts",
  "tests/intake-archive-safety.test.ts",
  "tests/comic-number.test.ts",
  "tests/comicinfo-xml.test.ts",
  "tests/comic-collection-coverage.test.ts",
  "tests/comic-reader-preferences.test.ts",
  "tests/reader-security-policy.test.ts",
  "tests/isbn-registration.test.ts",
  "tests/test-database.test.ts",
  "tests/task-platform-scheduling.test.ts",
  "tests/administration-configuration.test.ts",
  "tests/admin-search.test.ts",
  "tests/admin-sections.test.ts",
  "tests/book-canonical-fields.test.ts",
  "tests/book-series-migration.test.ts",
  "tests/ci-aggregate-required.test.ts",
  "tests/ci-select-checks.test.ts",
  "tests/harness-isolation.test.ts",
  "tests/sql-lint.test.ts",
  "tests/challenges.test.ts",
  "tests/channels-schedule-solver.test.ts",
  "tests/job-timing-profile.test.ts",
  "tests/club-discussion-anchors.test.ts",
  "tests/club-overview.test.ts",
  "tests/club-poll-discovery.test.ts",
  "tests/club-quotes.test.ts",
  "tests/club-rating-aggregate.test.ts",
  "tests/club-selection.test.ts",
  "tests/club-spoiler.test.ts",
  "tests/club-work-display.test.ts",
  "tests/clubs-maturity-unit.test.ts",
  "tests/custom-metadata-fields-validation.test.ts",
  "tests/epub-opf-extractor.test.ts",
  "tests/epub-opf-write.test.ts",
  "tests/goodreads-csv.test.ts",
  "tests/goal-evaluation.test.ts",
  "tests/goals-engine.test.ts",
  "tests/hardcover-auth.test.ts",
  "tests/hardcover-edition-selection.test.ts",
  "tests/hardcover-parser.test.ts",
  "tests/ingestion-formats.test.ts",
  "tests/m3u-parser.test.ts",
  "tests/media-identity.test.ts",
  "tests/metadata-canonical.test.ts",
  "tests/metadata-merge.test.ts",
  "tests/metadata-plugin-contract.test.ts",
  "tests/metadata-edition-safety.test.ts",
  "tests/metadata-provider-policy.test.ts",
  "tests/metadata-module-resolution.test.ts",
  "tests/providers/hardcover.test.ts",
  "tests/providers/open-library.test.ts",
  "tests/metadata-persistence.test.ts",
  "tests/metadata-source-category.test.ts",
  "tests/metadata-sources.test.ts",
  "tests/movies-ingest.test.ts",
  "tests/orders-portability.test.ts",
  "tests/open-library-edition-preference.test.ts",
  "tests/open-library-parser.test.ts",
  "tests/outbound-fetch.test.ts",
  "tests/path-security.test.ts",
  "tests/person-canonical-field-kinds.test.ts",
  "tests/plain-text.test.ts",
  "tests/playback-shared.test.ts",
  "tests/presence-realtime.test.ts",
  "tests/realtime-hub.test.ts",
  "tests/podcasts-enclosure-validation.test.ts",
  "tests/podcasts-feed-parser.test.ts",
  "tests/podcasts-feed-sync.test.ts",
  "tests/ratings-calculation.test.ts",
  "tests/ratings-draft.test.ts",
  "tests/reading-position.test.ts",
  "tests/locator-service.test.ts",
  "tests/journal-foundation-unit.test.ts",
  "tests/stats-aggregate.test.ts",
  "tests/stats-range.test.ts",
  "tests/task-key.test.ts",
  "tests/test-partitions.test.ts",
  "tests/tv-episode-order.test.ts",
  "tests/tv-import-heuristics.test.ts",
  "tests/video-metadata-providers.test.ts",
  "tests/video-playback-foundation.test.ts",
  "tests/unit.test.ts",
  "tests/zod-v4-patch-schemas.test.ts",
  "tests/no-google-fonts.test.ts",
  "tests/user-identity-allocation.test.ts",
  "tests/social-relationships.test.ts",
  "tests/social-comments-moderation.test.ts",
  "tests/social-wave5.test.ts",
  "tests/messaging-bridge-contracts.test.ts",
  "tests/identity-settings-security.test.ts",
  "tests/fonts-validation.test.ts",
  "tests/home-layout-contract.test.ts",
  "tests/shelf-artwork-validation.test.ts",
  "tests/universes-unit.test.ts",
  "tests/module20-calendar-unit.test.ts",
] as const;

export function unitTestFiles(): string[] {
  return [...webUnitTestFiles(), ...serverUnitTestFiles].sort();
}

/**
 * Migration and baseline schema integration tests.
 * Runs under CI / Database migrations.
 */
export const migrationIntegrationTestFiles = [
  "tests/baseline-schema-seed.test.ts",
  "tests/startup-migrations.test.ts",
] as const;

/**
 * Media domain integration tests.
 */
export const mediaIntegrationTestFiles = [
  "tests/comics-catalog.test.ts",
  "tests/comic-editions.test.ts",
  "tests/comic-archive.test.ts",
  "tests/opds.test.ts",
  "tests/audiobooks-api.test.ts",
  "tests/audiobooks-import.test.ts",
  "tests/audiobooks-media-model.test.ts",
  "tests/audiobooks-playback-progress.test.ts",
  "tests/audiobooks-relationships.test.ts",
  "tests/audiobooks-search.test.ts",
  "tests/books-api.test.ts",
  "tests/books-detail.test.ts",
  "tests/books-import.test.ts",
  "tests/books-media-model.test.ts",
  "tests/books-metadata-editor.test.ts",
  "tests/books-reader-bookmarks.test.ts",
  "tests/books-reader-progress.test.ts",
  "tests/books-search.test.ts",
  "tests/epub-publication.test.ts",
  "tests/goodreads-import.test.ts",
  "tests/metadata-custom-fields.test.ts",
  "tests/metadata-datasets.test.ts",
  "tests/metadata-enrichment.test.ts",
  "tests/metadata-formatting-service.test.ts",
  "tests/metadata-policies.test.ts",
  "tests/metadata-provider-infrastructure.test.ts",
  "tests/metadata-providers.test.ts",
  "tests/movies-api.test.ts",
  "tests/music-api.test.ts",
  "tests/music-maturity.test.ts",
  "tests/music-ingest.test.ts",
  "tests/music-media-model.test.ts",
  "tests/music-playback.test.ts",
  "tests/music-playlists.test.ts",
  "tests/music-search.test.ts",
  "tests/people-credits.test.ts",
  "tests/people-metadata-edit.test.ts",
  "tests/physical-holdings.test.ts",
  "tests/physical-registration.test.ts",
  "tests/playback-api.test.ts",
  "tests/podcasts-api.test.ts",
  "tests/podcasts-maturity.test.ts",
  "tests/podcasts-playback-progress.test.ts",
  "tests/podcasts-prepare.test.ts",
  "tests/shelves.test.ts",
  "tests/shelves-maturity-acceptance.test.ts",
  "tests/universes-maturity-acceptance.test.ts",
  "tests/tv-api.test.ts",
  "tests/live-tv-channels.test.ts",
  "tests/connected-accounts-and-interop.test.ts",
  "tests/video-domain-personal-state.test.ts",
  "tests/video-foundation-api.test.ts",
] as const;

/**
 * User, social, reading-progress, clubs, ratings, stats, and profile integration tests.
 */
export const userIntegrationTestFiles = [
  "tests/achievements.test.ts",
  "tests/activity.test.ts",
  "tests/calendar-api.test.ts",
  "tests/challenges-social.test.ts",
  "tests/club-check-ins.test.ts",
  "tests/club-discussion-anchors-api.test.ts",
  "tests/club-discussion.test.ts",
  "tests/club-overview-api.test.ts",
  "tests/club-presence-api.test.ts",
  "tests/club-quotes-api.test.ts",
  "tests/club-reading-room-api.test.ts",
  "tests/club-schedules.test.ts",
  "tests/club-works.test.ts",
  "tests/clubs-maturity-acceptance.test.ts",
  "tests/journal-wave5-acceptance.test.ts",
  "tests/clubs-revision-api.test.ts",
  "tests/clubs.test.ts",
  "tests/home-api.test.ts",
  "tests/home-layout-api.test.ts",
  "tests/presence.test.ts",
  "tests/profile-platform.test.ts",
  "tests/ratings-api.test.ts",
  "tests/user-ratings-system.test.ts",
  "tests/reading-activity-service.test.ts",
  "tests/reading-progress-api.test.ts",
  "tests/reading-progress-service.test.ts",
  "tests/reading-progress-sync.test.ts",
  "tests/reading-session-service.test.ts",
  "tests/social-acceptance.test.ts",
  "tests/stats-api.test.ts",
  "tests/wave0-foundation-acceptance.test.ts",
  "tests/module18-acceptance.test.ts",
  "tests/module20-acceptance.test.ts",
  "tests/theme-persistence.test.ts",
  "tests/user-lifecycle.test.ts",
  "tests/user-preference-json-atomicity.test.ts",
  "tests/user-profiles.test.ts",
] as const;

/**
 * Lightweight intake, worker, jobs, and task-platform integration tests (shard 1).
 */
export const ingestionCoreIntegrationTestFiles = [
  "tests/intake-registration.test.ts",
  "tests/ingest-storage-containment.test.ts",
  "tests/worker-idle-budget.test.ts",
  "tests/job-execution.test.ts",
  "tests/jobs-handlers.test.ts",
  "tests/task-platform.test.ts",
] as const;

/**
 * Independent media processing & storage integration tests (shard 2).
 */
export const ingestionMediaIntegrationTestFiles = [
  "tests/media-processing.test.ts",
] as const;

/** Combined worker, jobs, intake and task-platform integration tests. */
export const backendIntegrationTestFiles = [
  ...ingestionCoreIntegrationTestFiles,
  ...ingestionMediaIntegrationTestFiles,
] as const;

/**
 * Intentional production-timing reruns (`FEYLORE_JOB_TIMING=production`).
 */
export const productionTimingRecoveryTestFiles = [
  "tests/job-execution.test.ts",
] as const;

/** Opt-in suites excluded from normal CI partitions. */
export const optInTestDirectories = [
  {
    directory: "tests/acceptance",
    reason:
      "Opt-in acceptance suites with capability/environment gates; separate from normal integration selection.",
  },
] as const;

export const optInTestFiles = [] as const;

export function discoverTestFiles(root = "tests"): string[] {
  const results: string[] = [];
  walk(root, results);
  return results.sort();
}

function walk(dir: string, results: string[]): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry).replaceAll("\\", "/");
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, results);
      continue;
    }
    if (entry.endsWith(".test.ts")) results.push(full);
  }
}

function listTestFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".test.ts"))
    .map((name) => `${dir}/${name}`.replaceAll("\\", "/"));
}

export function coreIntegrationTestFiles(): string[] {
  const claimed = new Set<string>([
    ...unitTestFiles(),
    ...migrationIntegrationTestFiles,
    ...mediaIntegrationTestFiles,
    ...userIntegrationTestFiles,
    ...ingestionCoreIntegrationTestFiles,
    ...ingestionMediaIntegrationTestFiles,
    ...optInTestFiles,
  ]);
  const optInPrefixes = optInTestDirectories.map((d) => `${d.directory}/`);
  return discoverTestFiles().filter((file) => {
    if (claimed.has(file)) return false;
    if (optInPrefixes.some((prefix) => file.startsWith(prefix))) return false;
    return true;
  });
}

export function apiIntegrationTestFiles(): string[] {
  return [
    ...migrationIntegrationTestFiles,
    ...coreIntegrationTestFiles(),
    ...mediaIntegrationTestFiles,
    ...userIntegrationTestFiles,
  ].sort();
}

export function integrationTestFiles(): string[] {
  return [
    ...migrationIntegrationTestFiles,
    ...coreIntegrationTestFiles(),
    ...mediaIntegrationTestFiles,
    ...userIntegrationTestFiles,
    ...ingestionCoreIntegrationTestFiles,
    ...ingestionMediaIntegrationTestFiles,
  ].sort();
}
