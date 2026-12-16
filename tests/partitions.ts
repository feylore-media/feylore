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
  "tests/ci-select-checks.test.ts",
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
] as const;

/** Combined unit selection (matches historical `pnpm test:unit`). */
export function unitTestFiles(): string[] {
  return [...webUnitTestFiles(), ...serverUnitTestFiles].sort();
}

/**
 * Worker, jobs, ingestion and task-platform integration tests.
 * Runs under CI / Backend.
 */
export const backendIntegrationTestFiles = [
  "tests/ingest-default-library.test.ts",
  "tests/ingest-duplicate.test.ts",
  "tests/ingest-failure.test.ts",
  "tests/ingest-filesystem.test.ts",
  "tests/ingestion-audio-artwork.test.ts",
  "tests/ingestion-automatic-groups.test.ts",
  "tests/ingestion-conversion.test.ts",
  "tests/ingestion-groups.test.ts",
  "tests/ingestion-indexed-domains.test.ts",
  "tests/ingestion-watched-media.test.ts",
  "tests/ingestion-intake-safety.test.ts",
  "tests/ingestion-local-domains.test.ts",
  "tests/ingestion-module-eligibility.test.ts",
  "tests/ingestion-native-archives.test.ts",
  "tests/ingestion-profile-snapshot.test.ts",
  "tests/ingestion-reporting.test.ts",
  "tests/ingestion-state.test.ts",
  "tests/ingestion-storage-independence.test.ts",
  "tests/ingestion-storage-policies.test.ts",
  "tests/ingestion-transfer-recovery.test.ts",
  "tests/ingestion-transport.test.ts",
  "tests/ingestion-video.test.ts",
  "tests/ingest-library-scan.test.ts",
  "tests/ingest-offline-source.test.ts",
  "tests/ingest-pipeline.test.ts",
  "tests/ingest-recovery.test.ts",
  "tests/ingest-storage-containment.test.ts",
  "tests/ingest-upload.test.ts",
  "tests/ingest-watcher.test.ts",
  "tests/job-execution.test.ts",
  "tests/jobs-handlers.test.ts",
  "tests/task-platform.test.ts",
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

/** Integration files not claimed by the backend partition (CI / API & Database). */
export function apiIntegrationTestFiles(): string[] {
  const unit = new Set(unitTestFiles());
  const backend = new Set<string>(backendIntegrationTestFiles);
  const optInFiles = new Set<string>(optInTestFiles);
  const optInPrefixes = optInTestDirectories.map((d) => `${d.directory}/`);
  return discoverTestFiles().filter((file) => {
    if (unit.has(file)) return false;
    if (backend.has(file)) return false;
    if (optInFiles.has(file)) return false;
    if (optInPrefixes.some((prefix) => file.startsWith(prefix))) return false;
    return true;
  });
}

/** All normal integration files (backend ∪ api). */
export function integrationTestFiles(): string[] {
  return [...backendIntegrationTestFiles, ...apiIntegrationTestFiles()].sort();
}
