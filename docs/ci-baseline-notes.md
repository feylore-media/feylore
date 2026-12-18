# CI wall-clock / runner-minute baseline notes

Record before/after measurements for the CI efficiency work. Fill GitHub Actions run summaries when comparable PR runs exist. **Do not claim measured CI improvements from local timings alone.**

## After Wave A–E restructuring (native PG 16 + 12-job parallel decomposition)

> **Hosted GitHub Actions acceptance status:** Pending authorized push. Do not claim hosted CI speedups from local timings alone.

### Cold-cache vs warm-cache GitHub Actions matrix (to fill after authorized push)

| PR class | Jobs run | Cold wall-clock | Warm wall-clock | Total runner-min | Setup overhead |
| --- | --- | --- | --- | --- | --- |
| Documentation-only | `quality` | pending push | pending push | pending push | pending push |
| Frontend-only | `quality`, `frontend` | pending push | pending push | pending push | pending push |
| Media domain | `quality`, `sql`, `backend-unit`, `integration-media` | pending push | pending push | pending push | pending push |
| Ingestion-focused | `quality`, `sql`, `backend-unit`, `integration-ingestion-{core,media}`, `integration-recovery` | pending push | pending push | pending push | pending push |
| Shared infrastructure / `develop` push | Full 12-job matrix | pending push | pending push | pending push | pending push |

### Harness concurrency benchmark (1 / 2 / 4 workers via `scripts/ci/benchmark-harness.mjs`)

Default remains `fileParallelism: false` (`FEYLORE_TEST_WORKERS=1`) until benchmarked against native PostgreSQL 16:

| Partition | 1 worker wall | 2 workers wall | 4 workers wall | Template migrate | Avg DB clone | Isolation verdict |
| --- | --- | --- | --- | --- | --- | --- |
| `integration-migrations` | pending PG 16 run | pending PG 16 run | pending PG 16 run | pending | pending | pending |
| `integration-core` | pending PG 16 run | pending PG 16 run | pending PG 16 run | pending | pending | pending |
| `integration-media` | pending PG 16 run | pending PG 16 run | pending PG 16 run | pending | pending | pending |
| `integration-user` | pending PG 16 run | pending PG 16 run | pending PG 16 run | pending | pending | pending |
| `integration-ingestion-core` | pending PG 16 run | pending PG 16 run | pending PG 16 run | pending | pending | pending |
| `integration-ingestion-media` | pending PG 16 run | pending PG 16 run | pending PG 16 run | pending | pending | pending |

## Before (always-on five job matrix)

| Job | Typical wall-clock (fill from Actions) | Notes |
| --- | --- | --- |
| Quality | | |
| Frontend | | |
| Backend | | Dominated by ingestion integration |
| API & Database | | |
| Docker | | |
| **Aggregate wall-clock** | | Max of parallel jobs |
| **Total runner-minutes** | | Sum of job durations |

Source: last green `develop` CI run prior to change-aware selection. Comparable Actions numbers were not available in this acceptance environment.

## After (change-aware + aggregate)

| PR class | Jobs run | Aggregate wall-clock (Actions) | Runner-minutes (Actions) |
| --- | --- | --- | --- |
| Documentation-only | quality | pending first PR | pending |
| Frontend-only | quality + frontend | pending | pending |
| Ingestion-focused | quality + backend | pending | pending |
| Shared infrastructure | full matrix | pending | pending |

## Local acceptance evidence — 2026-12-12

Disposable DB: `feylore_test_accept_690665` on `feylore-test-pg` (`localhost:5433`). Host: Windows x64.

### Suites

| Suite | Result | Duration | Notes |
| --- | --- | --- | --- |
| Full integration (`vitest.integration.config.ts`) | **1000 passed**, 9 failed, 42 skipped | ~41.6 min wall | See failure disposition below |
| API integration (`vitest.integration.api.config.ts`) | **718 passed**, 3 failed, 0 skipped | ~7.0 min wall | All three failures are Windows `postgres_backup_requires_linux` / backup-policy 422 |
| Unit (`vitest.unit.config.ts`) | 578 passed after settlement-test fix | ~24s | One settlement assertion fixed for Prettier wrapping |
| Targeted (test timing): automatic-groups, video, job-execution, intake-safety, offline | 112 passed, 2 failed | ~12.4 min | Fence test + one flaky companion case under shortened lease |
| Targeted (production timing): job-execution + automatic-groups | **32/32 passed** | ~5 min | Fence/recovery semantics green |
| CI selection + aggregate unit | passed | <1s | Includes docs/frontend/ingestion/shared/unknown/deleted/renamed |
| Workflow independence script | passed | <1s | `scripts/ci/verify-workflows.mjs` |
| `pnpm typecheck` | passed | | After moving selection into `src/shared/ci-select-checks.ts` |
| `pnpm lint` | 0 errors, 23 known warnings | | Unchanged warning baseline |
| `pnpm db:check` | passed | | 95 migrations |
| `pnpm build` | passed | | |

### Full-integration failure disposition (9)

| Failure | Disposition |
| --- | --- |
| `maintenance` PostgreSQL backup create/verify | **Expected on Windows** (`postgres_backup_requires_linux`) |
| `maintenance` backup policy conflict coordination | **Expected on Windows** (backup task gated) |
| `maintenance` backup policy HTTP 422 | Related backup eligibility / Windows; not introduced by Waves A–B CI changes |
| `ingestion-intake-safety` archive inflation bound | Pre-existing/platform; not auth/deadlock |
| `ingestion-transfer-recovery` disk exhaustion / inode / retirement | Timeouts / expectation mismatch under local Windows; not duplicate publication |
| `ingestion-storage-independence` final-copy disk exhaustion | Timeout (~30s); local harness limit |
| `ingestion-storage-policies` archive originals | Timeout (~30s); local harness limit |

**Not observed as regressions from this work:** unexpected unhandled deadlocks failing suites, auth retry amplification, duplicate canonical publication in concurrent video/groups suites, or source modification on reference-only paths (those cases passed).

Deadlock stderr was logged at least once during groups (`deadlock detected`) and classified/recovered; suite continued. Operational logging of `pgErrorCode=40P01` is implemented.

### Shortened vs production timing

| Profile | Poll | Lease | Heartbeat | Reconcile | Result |
| --- | --- | --- | --- | --- | --- |
| Test | 0.5s (pg-boss floor) | 5s | 200ms | 250ms | Broad ingest OK; **fence stale-worker test unreliable** |
| Production | 0.5s | 15s | 1000ms | 1000ms | Fence + automatic-groups **32/32** |

Limitation: shortened leases must not be used alone to claim recovery correctness. Keep `FEYLORE_JOB_TIMING=production` for fence/recovery suites.

### 25 slowest integration cases (local, this run)

Durations include failures that hit ~30s timeouts. Dominant cost remains multi-member group publication, conversion recovery, and coordinated recovery—not CI selection overhead.

1. ~30.1s storage-independence disk exhaustion (failed/timeout)
2. ~30.0s storage-policies archive originals (failed/timeout)
3. ~28.7s conversion killed-owner recovery (passed)
4. ~28.7s conversion EPUB3 skip/overlays (passed)
5. ~28.5s transfer-recovery disk exhaustion (failed/timeout)
6. ~28.5s transfer-recovery inode checkpoint (failed/timeout)
7. ~22.6s coordinated TTRPG recovery (passed)
8. ~20.3s groups late companion (passed)
9. ~19.9s TTRPG logical group (passed)
10. ~19.8s video multipart TV (passed)
11. ~19.4s video multipart movies (passed)
12–25. Group worker termination / artwork / ISBN / conversion / hashing cases (~15–19s)

**Remaining harness overhead (not production optimization):** fixture/worker startup per file, FFmpeg/video fixture cost, 30s timeouts on disk-exhaustion simulations, graceful worker shutdown waits, pg-boss 500ms poll floor.

### Auth / concurrency spot checks

- Video: concurrent duplicate movies/TV passed; revoked TV destination passed; coordinated multipart termination recovery passed.
- Automatic groups: concurrent byte duplicates passed; reference-only no source modification passed (full suite).
- Offline source: passed under test timing.

## Acceptance

- Selection matrix unit tests green (`tests/ci-select-checks.test.ts`).
- Unknown paths fall back to broader coverage.
- Expensive validation remains dispatch-only / unscheduled.
- Full integration run completed for this change (local disposable DB). Comparable **GitHub Actions** wall-clock/runner-minute deltas remain **pending** first PR with the new aggregate check.

## Architecture audit supplemental measurements � 2026-12-18

A disposable local Docker Desktop PostgreSQL 16 instance was used for a diagnostic run on Windows. This does not replace hosted Linux measurements.

| Measurement | Result |
| --- | --- |
| Migrated template initialization (migration partition) | 2.105s / 2.120s / 2.097s at 1 / 2 / 4 workers |
| Average database clone | 80ms / 98ms / 164ms at 1 / 2 / 4 workers |
| Migration partition | 35.02s / 23.06s / 17.37s; 12/12 pass per setting |
| Ingestion media/storage | 38m31s; 277/279 pass, two local timeouts; hosted successful baseline 26m17s Vitest / 26m49s job |
| Runner CPU-minutes and teardown/app/worker/fixture attribution | Not captured locally; collect on hosted Linux before worker-count changes |

The complete hosted per-file inventory and separate local supplementary metrics are in [CI-TEST-INVENTORY.json](CI-TEST-INVENTORY.json). Exact local timeout names and their hosted successes are recorded in [CI-TEST-ARCHITECTURE-REVIEW.md](CI-TEST-ARCHITECTURE-REVIEW.md). The architecture implementation branch remains unhosted until its PR is created and required checks run.
