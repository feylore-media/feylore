# CI efficiency and architecture

Primary objective: keep full standard CI under **10 minutes** wall-clock and scoped PRs substantially faster while preserving full PostgreSQL integration coverage, migration safety, and failure visibility.

Production ingestion throughput investigation remains a **separate**, measurement-gated stream and is **not** required to close CI efficiency work.

## Orchestration safeguards

- **Stable aggregate required check:** job `CI required` (`ci-required`) always runs and validates all 12 routine jobs via [`scripts/ci/aggregate-required.mjs`](../scripts/ci/aggregate-required.mjs). Any applicable failed, cancelled, or unexpectedly skipped job fails the aggregate.
- **Cancel superseded PR runs:** `concurrency.cancel-in-progress` on pull requests in [`ci.yml`](../.github/workflows/ci.yml).
- **Centralized deterministic selection:** [`scripts/ci/select-checks.ts`](../scripts/ci/select-checks.ts) / [`src/shared/ci-select-checks.ts`](../src/shared/ci-select-checks.ts) evaluates the **complete** PR diff (`base...head`). Unit-tested in [`tests/ci-select-checks.test.ts`](../tests/ci-select-checks.test.ts).
- **CodeRabbit automatic PR labeling (`.coderabbit.yaml`):** Reconciled with existing repository labels (`documentation`, `accessibility`, `bug`, `enhancement`, `dependencies`, `github_actions`, `docker`). Labels are **informational/triage only** — deterministic path-based selection remains strictly authoritative.
- **Conservative fallback:** unknown paths, shared infrastructure (jobs, db, auth, lockfile, workflows, harness, migrations), and pushes to `develop` select the full routine matrix.
- **Zero PostgreSQL Docker Hub pulls in CI, Nightly, and Performance:** Standard jobs pin `ubuntu-24.04` and provision native PostgreSQL 16 server + client tools (`psql`, `pg_dump`, `pg_restore` 16.x) via [`.github/actions/setup-postgres/action.yml`](../.github/actions/setup-postgres/action.yml) with explicit version verification.
- **Resilient reporting and workflow preflight:** Every `write-test-summary.mjs` call is guarded against pre-checkout failures so reporting never throws `MODULE_NOT_FOUND` or masks the original failure. [`scripts/ci/verify-workflows.mjs`](../scripts/ci/verify-workflows.mjs) runs in `Quality` to verify all workflow script/action references and invariants.
- **Optional validation independence:** [`performance.yml`](../.github/workflows/performance.yml) is `workflow_dispatch` only (no schedule, no PR trigger, `contents: read`). Browser acceptance (`tests/acceptance`) and `tests/ingestion-workload.test.ts` remain opt-in.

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
- **Historical baseline ([`scripts/sql-lint-baseline.json`](../scripts/sql-lint-baseline.json)):** SHA-256 hashes for all 101 historical migrations prevent accidental reformatting or post-commit edits that would break Drizzle checksums.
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
| Shared infrastructure / `drizzle/` / unknown / push to `develop` | Full 12-job matrix |

## Test timing profiles and harness concurrency

- **Timing profiles** ([`timing-profile.ts`](../src/server/modules/jobs/timing-profile.ts)): Standard test runs use shortened leases; `integration-recovery` runs under `FEYLORE_JOB_TIMING=production` so shortened leases cannot hide fencing or crash-recovery defects.
- **Partition uniqueness** ([`tests/test-partitions.test.ts`](../tests/test-partitions.test.ts)): Every discovered test belongs to exactly one primary partition or opt-in directory; `productionTimingRecoveryTestFiles` is explicitly validated as an intentional production-timing rerun subset.
- **Harness isolation & concurrency benchmarking:** `vitest.config.ts` keeps `fileParallelism: false` by default. [`tests/helpers/isolate-test-database.ts`](../tests/helpers/isolate-test-database.ts) serializes `CREATE DATABASE ... TEMPLATE` with a PostgreSQL advisory lock and assigns per-file isolated `STORAGE_ROOT`/`INGEST_ROOT`/`LIBRARY_*_ROOT` paths. Benchmark concurrency at 1, 2, and 4 workers via:

```bash
node scripts/ci/benchmark-harness.mjs --config vitest.integration.core.config.ts --workers 1,2,4
```

Do not raise the default worker count until 1/2/4-worker benchmarks confirm zero isolation regressions on native PostgreSQL 16.

## Measuring improvement

Record cold-cache and warm-cache wall-clock duration, total runner-minutes, setup overhead, and slowest test files in [ci-baseline-notes.md](ci-baseline-notes.md). Hosted GitHub Actions acceptance remains pending until a push is authorized.

## Branch protection

Require the stable aggregate check name **`CI / CI required`** (and `CodeQL / Analyze`). Do **not** require individual optional jobs or Performance.
