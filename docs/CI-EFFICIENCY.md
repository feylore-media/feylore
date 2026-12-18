# CI efficiency and architecture

Primary objective: provide fast dependency-aware PR and develop feedback while running comprehensive functional, media-compatibility, and recovery coverage nightly. Stable releases retain full validation and promote the exact tested multi-platform candidate. Preserve SQL quality, migration integrity, PostgreSQL isolation, and failure visibility.

Production ingestion throughput investigation remains a **separate**, measurement-gated stream and is **not** required to close CI efficiency work.

## Orchestration safeguards

- **Stable aggregate required check:** job `CI required` (`ci-required`) always runs and validates all 12 routine jobs via [`scripts/ci/aggregate-required.mjs`](../scripts/ci/aggregate-required.mjs). Any applicable failed, cancelled, or unexpectedly skipped job fails the aggregate.
- **Cancel superseded PR runs:** `concurrency.cancel-in-progress` on pull requests in [`ci.yml`](../.github/workflows/ci.yml).
- **Complete changed-range selection:** [`scripts/ci/resolve-changed-files.mjs`](../scripts/ci/resolve-changed-files.mjs) compares the PR merge base to the full PR head and the pushed `before` tree to the final `after` tree. Multi-commit pushes are evaluated as one range; `--no-renames` reports both deleted and added paths. Missing SHAs, zero-SHA first pushes, failed diffs, non-PR/push events, and explicit full-validation requests use the full matrix. Path-to-job selection remains centralized in [`src/shared/ci-select-checks.ts`](../src/shared/ci-select-checks.ts), with coverage in [`tests/ci-select-checks.test.ts`](../tests/ci-select-checks.test.ts) and [`tests/ci-changed-files.test.ts`](../tests/ci-changed-files.test.ts).
- **CodeRabbit automatic PR labeling (`.coderabbit.yaml`):** Reconciled with existing repository labels (`documentation`, `accessibility`, `bug`, `enhancement`, `dependencies`, `github_actions`, `docker`). Labels are **informational/triage only** â€” deterministic path-based selection remains strictly authoritative.
- **Conservative fallback:** unknown paths and shared infrastructure (jobs, db, auth, lockfile, workflows, harness, migrations) select the full routine matrix. Develop pushes use the same dependency-aware selection as PRs. Manual runs expose a `full_validation` override; Nightly always enables it.
- **Zero PostgreSQL Docker Hub pulls in CI, Nightly, and Performance:** Standard jobs pin `ubuntu-24.04` and provision native PostgreSQL 16 server + client tools (`psql`, `pg_dump`, `pg_restore` 16.x) via [`.github/actions/setup-postgres/action.yml`](../.github/actions/setup-postgres/action.yml) with explicit version verification.
- **Resilient reporting and workflow preflight:** Every `write-test-summary.mjs` call is guarded against pre-checkout failures so reporting never throws `MODULE_NOT_FOUND` or masks the original failure. Test artifact uploads include hidden files because Vitest JSON/JUnit reports use dotfile names. [`scripts/ci/verify-workflows.mjs`](../scripts/ci/verify-workflows.mjs) runs in `Quality` to verify all workflow script/action references and invariants.
- **Optional validation independence:** [`performance.yml`](../.github/workflows/performance.yml) is `workflow_dispatch` only (no schedule, no PR trigger, `contents: read`). Browser acceptance (`tests/acceptance`) and `tests/ingestion-workload.test.ts` remain opt-in.

## Test audit and acceptance tracking

The full 257-file test inventory, hosted per-file counts/durations, resource flags and proposed dispositions are in [CI-TEST-INVENTORY.json](CI-TEST-INVENTORY.json) and [CI-TEST-INVENTORY.csv](CI-TEST-INVENTORY.csv). The guarantee-by-guarantee analysis and remaining hosted measurements are in [CI-TEST-ARCHITECTURE-REVIEW.md](CI-TEST-ARCHITECTURE-REVIEW.md). Current branch implementation is pushed as `ci/layered-validation-release-integrity`; its PR and hosted acceptance remain pending GitHub API authentication. Earlier PR #77/nightly evidence documents the prior stabilization state only.

## Routine CI jobs

| Job | Runner / PG 16 | Archive reader | Responsibility |
| --- | --- | --- | --- |
| `quality` | `ubuntu-24.04` / No | No | `verify-workflows.mjs`, `pnpm lint`, `pnpm format:check` |
| `sql-quality` | `ubuntu-24.04` / No | No | `pnpm lint:sql` (`db:check`, `pglast` migrations + static TS SQL, SQLFluff, Squawk on new SQL; historical migrations baselined) |
| `frontend` | `ubuntu-24.04` / No | No | `pnpm typecheck:web`, web unit tests (`tests/web/`), `pnpm build:web` |
| `backend-unit` | `ubuntu-24.04` / No | No | `pnpm typecheck:server`, server/shared unit tests |
| `db-migrations` | `ubuntu-24.04` / Native PG 16 | No | Fresh `pnpm db:migrate`, idempotent re-run, migration tests + populated snapshot-to-head upgrade (`tests/populated-migration-upgrade.test.ts`) |
| `integration-core` | `ubuntu-24.04` / Native PG 16 | No | Auth, RBAC, OIDC, admin, maintenance/backups, notifications, fonts, privacy, downloads, settings, config, orders |
| `integration-media` | `ubuntu-24.04` / Native PG 16 | Yes | Books, audiobooks, music, movies, TV, podcasts, EPUB, metadata, people, physical holdings, playback, shelves |
| `integration-user` | `ubuntu-24.04` / Native PG 16 | No | Clubs, reading progress/sessions, ratings, stats, presence, profiles, achievements, challenges, calendar, home, themes |
| `integration-ingestion-core` | `ubuntu-24.04` / Native PG 16 | Yes | Core ingestion pipeline, watcher, upload, scan, jobs, task-platform |
| `integration-ingestion-media` | `ubuntu-24.04` / Native PG 16 | Yes | Media/group/conversion/video/storage-policy/transfer-recovery ingestion |
| `integration-recovery` | `ubuntu-24.04` / Native PG 16 | No | Intentional `FEYLORE_JOB_TIMING=production` rerun of `job-execution.test.ts` and `ingest-recovery.test.ts` |
| `docker` | `ubuntu-24.04` / Native PG 16 | No | Production image build + `--network host` smoke test (only on packaging/shared-infra changes) |

## PostgreSQL SQL quality (`pnpm lint:sql`)

Pinned and cached via [`.github/actions/setup-sql-tools/action.yml`](../.github/actions/setup-sql-tools/action.yml) and [`scripts/ci/requirements-sql.txt`](../scripts/ci/requirements-sql.txt) (`pglast==7.25`, `sqlfluff==4.6.0`, `squawk-cli==2.75.0`):

- **`pnpm db:check`:** Drizzle snapshot and migration journal ordering/timestamp checks.
- **Historical baseline ([`scripts/sql-lint-baseline.json`](../scripts/sql-lint-baseline.json)):** SHA-256 hashes for all 106 committed migrations prevent accidental reformatting or post-commit edits that would break Drizzle checksums. Future migrations remain strictly linted.
- **`pglast` (`libpg_query`):** Parses every migration in `drizzle/*.sql` and static non-interpolated SQL literals in `src/server/**/*.ts`.
- **SQLFluff (`.sqlfluff`, `dialect = postgres`) & Squawk (`.squawk.toml`, `pg_version = "16.0"`):** Strictly enforced on all new/unbaselined migrations.

## Selection matrix

| Change class | Selected routine jobs |
| --- | --- |
| Documentation / `.coderabbit.yaml` | `quality` |
| Frontend / web-only | `quality`, `frontend` |
| Media domain (`books`, `audiobooks`, `music`, `movies`, `tv`, `podcasts`, `metadata`, etc.) | `quality`, `sql`, `backend-unit`, `integration-media` |
| User/social domain (`clubs`, `reading`, `ratings`, `stats`, `presence`, `profiles`, etc.) | `quality`, `sql`, `backend-unit`, `integration-user` |
| Core/HTTP/admin (`http`, `admin`, `auth`, `maintenance`, `downloads`, etc.) | `quality`, `sql`, `backend-unit`, `integration-core` |
| Ingestion-focused | `quality`, `sql`, `backend-unit`, `integration-ingestion-core`, `integration-ingestion-media`, `integration-recovery` (+ `frontend` if shared/web touched) |
| Shared infrastructure / `drizzle/` / unknown / failed or uncertain diff | Full 12-job matrix |
| Develop push | Same dependency-aware selection using the complete `before..after` push range |
| Manual full-validation override / Nightly | Full 12-job matrix |

## Test timing profiles and harness concurrency

- **Timing profiles** ([`timing-profile.ts`](../src/server/modules/jobs/timing-profile.ts)): Standard test runs use shortened leases; `integration-recovery` runs under `FEYLORE_JOB_TIMING=production` so shortened leases cannot hide fencing or crash-recovery defects.
- **Partition uniqueness** ([`tests/test-partitions.test.ts`](../tests/test-partitions.test.ts)): Every discovered test belongs to exactly one primary partition or opt-in directory; `productionTimingRecoveryTestFiles` is explicitly validated as an intentional production-timing rerun subset.
- **Harness isolation & concurrency benchmarking:** `vitest.config.ts` keeps `fileParallelism: false` by default. [`tests/helpers/isolate-test-database.ts`](../tests/helpers/isolate-test-database.ts) serializes `CREATE DATABASE ... TEMPLATE` with a PostgreSQL advisory lock and assigns per-file isolated `STORAGE_ROOT`/`INGEST_ROOT`/`LIBRARY_*_ROOT` paths. Benchmark concurrency at 1, 2, and 4 workers via:

```bash
node scripts/ci/benchmark-harness.mjs --config vitest.integration.core.config.ts --workers 1,2,4
```

Do not raise the default worker count until 1/2/4-worker benchmarks confirm zero isolation regressions on native PostgreSQL 16.

## Measuring improvement

Record cold-cache and warm-cache wall-clock duration, total runner-minutes, setup overhead, and slowest test files in [ci-baseline-notes.md](ci-baseline-notes.md). Current hosted baseline is 32m08s nightly wall time, with ingestion media/storage taking 26m49s of job time. Use hosted Linux/PostgreSQL 16 runs for worker-count and stage-timing comparisons; local Windows/Docker timing is not a substitute.

## Nightly image and timeout diagnostics

- Nightly runs all routine validation checks except the reusable CI Docker job. Its independent candidate build performs image validation, avoiding the duplicate Docker build. Publishing waits for the full validation matrix and image checks.
- The multi-platform candidate is checked on AMD64 and ARM64, including readiness on ports 3000 and 3001, before the exact OCI artifact is promoted to `nightly` and the commit-SHA tag. Vulnerability reports are informational; secret scan results, scanner execution errors, and routine CI failures block promotion.
- The candidate is stored as a one-day workflow artifact and is not pushed to GHCR before validation succeeds. The same built artifact is published with digest preservation, without rebuilding. Publication verifies both tags resolve to the candidate digest and retrieves each platform SBOM plus SLSA provenance from that digest.
- Nightly workflow concurrency serializes publication, and the publish job refuses to publish if `develop` has advanced beyond the selected candidate SHA. The candidate itself never creates a public staging tag; the short-lived workflow artifact expires after one day.
- The `Nightly result summary` job reports commit selection, full validation, candidate checks, and publish outcomes in the workflow summary and fails if any required stage is incomplete.
- Stable release validation now builds one multi-platform OCI candidate, smoke-tests and scans both architectures, then promotes that exact candidate digest to stable tags. It verifies tag digests and retrieves both platform SBOMs and provenance; it does not rebuild after scanning.
- The ingestion media/storage job temporarily allows a 45-minute test command within a 50-minute job. It records verbose test output and PostgreSQL/process snapshots and uploads them even when the command times out. This is diagnostic headroom, not acceptance that a longer timeout alone resolves the failure.

Hosted acceptance completed through [PR #77](https://github.com/feylore-media/feylore/pull/77) and [final post-merge Nightly](https://github.com/feylore-media/feylore/actions/runs/50226832618) on `c7870243dded91ca42c95b5fa180d0deb2f545d3`. The full PR matrix passed; nightly passed all 11 applicable non-Docker checks and published the independently validated AMD64/ARM64 candidate. Ingestion media/storage passed 279/279 tests in 28m12s job time in PR CI and 26m49s in final nightly (26m17s Vitest duration). The final diagnostics sampled 13 isolated databases and found no blocking PIDs. See [CI stabilization acceptance](ci-stabilization-acceptance.md) for the digest, scan counts, tag/SBOM/provenance checks and full diagnostics disposition.

Acceptance is complete for the corrected hosted workflow. The historical Nightly #23 timeout cause remains unknown; current suite duration evidence is not a definitive explanation of that older run. Workflow summary quoting and all-database PostgreSQL activity sampling were corrected in PR #77.

## Branch protection

The repository ruleset payload for requiring **`CI / CI required`** on `develop` is stored at [`.github/rulesets/develop-required-ci.json`](../.github/rulesets/develop-required-ci.json). After authenticating `gh` with repository administration permission, apply it with `gh api --method POST repos/feylore-media/feylore/rulesets --input .github/rulesets/develop-required-ci.json`. This checkout's GitHub CLI credential is invalid, so remote enforcement remains pending. The ruleset requires PRs and the aggregate check, while allowing the repository's existing merge methods. Do **not** require individual optional jobs or Performance.
