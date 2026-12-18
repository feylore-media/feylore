import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Single source of truth for CI test partitions.
 *
 * Frontend unit review (2026-12-11): every former root unit test that imported
 * `src/web` exercises web modules (routes, playback, theme, account UI,
 * admin metadata UI, or React identity presentation). Those files live under
 * `tests/web/` so the web partition is directory-derived.
 *
 * `application-updates` and `user-identity` also cover shared/server helpers,
 * but each includes intentional web-module assertions, so they stay in web.
 */

/** Frontend unit tests: everything under tests/web/. */
export function webUnitTestFiles(): string[] {
  return listTestFiles("tests/web").sort();
}

/**
 * Server/shared unit tests that run without PostgreSQL.
 * Explicit list (excluding tests/web and opt-in directories).
 */
export const serverUnitTestFiles = [
  "tests/mp4-chapters.test.ts",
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
  "tests/ci-changed-files.test.ts",
  "tests/ci-select-checks.test.ts",
  "tests/harness-isolation.test.ts",
  "tests/sql-lint.test.ts",
  "tests/challenges.test.ts",
  "tests/ingestion-concurrent-lock-order.test.ts",
  "tests/ingestion-failure-class.test.ts",
  "tests/ingestion-locking-contract.test.ts",
  "tests/item-settlement.test.ts",
  "tests/job-timing-profile.test.ts",
  "tests/club-discussion-anchors.test.ts",
  "tests/club-overview.test.ts",
  "tests/club-poll-discovery.test.ts",
  "tests/club-quotes.test.ts",
  "tests/club-rating-aggregate.test.ts",
  "tests/club-selection.test.ts",
  "tests/club-spoiler.test.ts",
  "tests/club-work-display.test.ts",
  "tests/custom-metadata-fields-validation.test.ts",
  "tests/epub-opf-extractor.test.ts",
  "tests/epub-opf-write.test.ts",
  "tests/goodreads-csv.test.ts",
  "tests/goal-evaluation.test.ts",
  "tests/goals-engine.test.ts",
  "tests/hardcover-auth.test.ts",
  "tests/hardcover-edition-selection.test.ts",
  "tests/hardcover-parser.test.ts",
  "tests/ingestion-capabilities.test.ts",
  "tests/ingestion-formats.test.ts",
  "tests/publication-validation.test.ts",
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
  "tests/podcasts-enclosure-validation.test.ts",
  "tests/podcasts-feed-parser.test.ts",
  "tests/podcasts-feed-sync.test.ts",
  "tests/processing-templates.test.ts",
  "tests/ratings-calculation.test.ts",
  "tests/ratings-draft.test.ts",
  "tests/reading-position.test.ts",
  "tests/stats-aggregate.test.ts",
  "tests/stats-range.test.ts",
  "tests/task-key.test.ts",
  "tests/test-partitions.test.ts",
  "tests/tv-episode-order.test.ts",
  "tests/tv-import-heuristics.test.ts",
  "tests/unit.test.ts",
  "tests/zod-v4-patch-schemas.test.ts",
  "tests/no-google-fonts.test.ts",
  "tests/username.test.ts",
  "tests/identity-settings-security.test.ts",
  "tests/fonts-validation.test.ts",
  "tests/home-layout-contract.test.ts",
  "tests/shelf-artwork-validation.test.ts",
] as const;

/** Combined unit selection (matches historical `pnpm test:unit`). */
export function unitTestFiles(): string[] {
  return [...webUnitTestFiles(), ...serverUnitTestFiles].sort();
}

/**
 * Migration and upgrade-path integration tests.
 * Runs under CI / Database migrations.
 */
export const migrationIntegrationTestFiles = [
  "tests/administration-migration.test.ts",
  "tests/administration-wave-c-migration.test.ts",
  "tests/administration-wave-d-migration.test.ts",
  "tests/clubs-revision-migration.test.ts",
  "tests/maintenance-migration.test.ts",
  "tests/populated-migration-upgrade.test.ts",
  "tests/reading-progress-migration.test.ts",
  "tests/startup-migrations.test.ts",
] as const;

/**
 * Media domain integration tests (books, audiobooks, music, movies, TV,
 * podcasts, metadata, people, physical media, playback, shelves).
 * Runs under CI / Media domain integration.
 */
export const mediaIntegrationTestFiles = [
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
  "tests/ingest-identity-resolution.test.ts",
  "tests/metadata-custom-fields.test.ts",
  "tests/metadata-datasets.test.ts",
  "tests/metadata-enrichment.test.ts",
  "tests/metadata-formatting-service.test.ts",
  "tests/metadata-ingest.test.ts",
  "tests/metadata-policies.test.ts",
  "tests/metadata-provider-infrastructure.test.ts",
  "tests/metadata-providers.test.ts",
  "tests/movies-api.test.ts",
  "tests/music-api.test.ts",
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
  "tests/podcasts-playback-progress.test.ts",
  "tests/podcasts-prepare.test.ts",
  "tests/shelves.test.ts",
  "tests/tv-api.test.ts",
] as const;

/**
 * User, social, reading-progress, clubs, ratings, stats, and profile integration tests.
 * Runs under CI / User features integration.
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
  "tests/clubs-revision-api.test.ts",
  "tests/clubs.test.ts",
  "tests/home-api.test.ts",
  "tests/home-layout-api.test.ts",
  "tests/presence.test.ts",
  "tests/profile-platform.test.ts",
  "tests/ratings-api.test.ts",
  "tests/reading-activity-service.test.ts",
  "tests/reading-progress-api.test.ts",
  "tests/reading-progress-service.test.ts",
  "tests/reading-progress-sync.test.ts",
  "tests/reading-session-service.test.ts",
  "tests/stats-api.test.ts",
  "tests/theme-persistence.test.ts",
  "tests/user-lifecycle.test.ts",
  "tests/user-preference-json-atomicity.test.ts",
  "tests/user-profiles.test.ts",
] as const;

/**
 * Core ingestion, worker, jobs, and task-platform integration tests (shard 1).
 * Runs under CI / Ingestion core & workers.
 */
export const ingestionCoreIntegrationTestFiles = [
  "tests/ingest-default-library.test.ts",
  "tests/ingest-duplicate.test.ts",
  "tests/ingest-failure.test.ts",
  "tests/ingest-filesystem.test.ts",
  "tests/ingest-library-scan.test.ts",
  "tests/ingest-offline-source.test.ts",
  "tests/ingest-pipeline.test.ts",
  "tests/ingest-recovery.test.ts",
  "tests/ingest-storage-containment.test.ts",
  "tests/ingest-upload.test.ts",
  "tests/ingest-watcher.test.ts",
  "tests/ingestion-intake-safety.test.ts",
  "tests/ingestion-state.test.ts",
  "tests/job-execution.test.ts",
  "tests/jobs-handlers.test.ts",
  "tests/task-platform.test.ts",
] as const;

/**
 * Heavy media/group/conversion/storage ingestion integration tests (shard 2).
 * Runs under CI / Ingestion media & storage.
 */
export const ingestionMediaIntegrationTestFiles = [
  "tests/ingestion-audio-artwork.test.ts",
  "tests/ingestion-automatic-groups.test.ts",
  "tests/ingestion-conversion.test.ts",
  "tests/ingestion-groups.test.ts",
  "tests/ingestion-indexed-domains.test.ts",
  "tests/ingestion-local-domains.test.ts",
  "tests/ingestion-module-eligibility.test.ts",
  "tests/ingestion-native-archives.test.ts",
  "tests/ingestion-profile-snapshot.test.ts",
  "tests/ingestion-reporting.test.ts",
  "tests/ingestion-storage-independence.test.ts",
  "tests/ingestion-storage-policies.test.ts",
  "tests/ingestion-transfer-recovery.test.ts",
  "tests/ingestion-transport.test.ts",
  "tests/ingestion-video.test.ts",
  "tests/ingestion-watched-media.test.ts",
] as const;

/**
 * Combined worker, jobs, ingestion and task-platform integration tests.
 * Preserved as union for local `pnpm test:integration:backend`.
 */
export const backendIntegrationTestFiles = [
  ...ingestionCoreIntegrationTestFiles,
  ...ingestionMediaIntegrationTestFiles,
] as const;

/**
 * Intentional production-timing reruns (`FEYLORE_JOB_TIMING=production`).
 * Runs in the dedicated `integration-recovery` CI job so shortened test leases
 * cannot mask stale-worker fencing or crash-recovery defects.
 * Every entry MUST also belong to a primary integration partition.
 */
export const productionTimingRecoveryTestFiles = [
  "tests/job-execution.test.ts",
  "tests/ingest-recovery.test.ts",
] as const;

/**
 * Opt-in suites excluded from normal CI partitions.
 * Documented in DEVELOPMENT.md as capability/environment gated.
 */
export const optInTestDirectories = [
  {
    directory: "tests/acceptance",
    reason:
      "Opt-in acceptance suites with capability/environment gates; separate from normal integration selection.",
  },
] as const;

/**
 * Individual opt-in files excluded from normal CI partitions.
 * Heavy or environment-gated workloads that should not block Backend CI.
 */
export const optInTestFiles = ["tests/ingestion-workload.test.ts"] as const;

/** Recursively discover `*.test.ts` files under `tests/`. */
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

/**
 * Core backend integration tests (auth, RBAC, OIDC, admin, maintenance,
 * downloads, notifications, fonts, privacy, settings, config, orders) plus
 * any newly discovered integration test not explicitly claimed by another partition.
 * Runs under CI / Backend core integration.
 */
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

/**
 * Integration files outside the ingestion/worker partitions (preserved for
 * backward-compatible `pnpm test:integration:api`).
 */
export function apiIntegrationTestFiles(): string[] {
  return [
    ...migrationIntegrationTestFiles,
    ...coreIntegrationTestFiles(),
    ...mediaIntegrationTestFiles,
    ...userIntegrationTestFiles,
  ].sort();
}

/** All normal integration files (union of every primary integration partition). */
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
