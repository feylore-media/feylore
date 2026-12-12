# CI efficiency and optional validation

Primary objective: reduce routine PR wall-clock and runner-minutes while preserving correctness.

Production ingestion throughput investigation is a **separate**, measurement-gated stream and is **not** required to close CI efficiency work.

## Orchestration safeguards

- **Stable aggregate required check:** job `CI required` (`ci-required`) always runs and validates applicable routine job outcomes via [`scripts/ci/aggregate-required.mjs`](../scripts/ci/aggregate-required.mjs).
- **Cancel superseded PR runs:** `concurrency.cancel-in-progress` on pull requests in [`ci.yml`](../.github/workflows/ci.yml).
- **Centralized selection:** [`scripts/ci/select-checks.mjs`](../scripts/ci/select-checks.mjs) evaluates the **complete** PR diff (`base...head`). Rules are unit-tested in [`tests/ci-select-checks.test.ts`](../tests/ci-select-checks.test.ts).
- **Conservative fallback:** unknown paths and shared infrastructure (jobs, db, auth, lockfile, workflows, harness) select the full routine matrix.
- **Optional validation independence:** resilience, browser acceptance, benchmarks, and stress stay outside branch protection.
- **No auto-repeat of expensive work:** [`performance.yml`](../.github/workflows/performance.yml) is `workflow_dispatch` only (one-shot per dispatch; no pull_request trigger; no schedule).
- **Fork safety:** performance and CI use `contents: read`; no privileged self-hosted escalation from untrusted forks.
- **Reconcile before inventing:** extend existing workflows; do not add CI platforms unless measured results justify them.

## Routine vs optional

| Surface | When it runs | Required for merge |
| --- | --- | --- |
| Quality / Frontend / Backend / API / Docker | Change-aware selection | Via aggregate `CI required` when applicable |
| Performance / stress | Manual `workflow_dispatch` | No |
| Browser acceptance (`tests/acceptance`) | Opt-in / local | No |
| `tests/ingestion-workload.test.ts` | Opt-in | No |

## Selection matrix

| Change class | Expected routine jobs |
| --- | --- |
| Frontend / web-only | quality + frontend |
| Documentation-only | quality |
| Ingestion-focused | quality + backend (+ frontend if web files present) |
| Shared infrastructure / unknown | quality + frontend + backend + api + docker |
| HTTP / drizzle | includes api |

Unknown paths **must** fall back to broader coverage.

## Test timing profiles

Harness-injected via [`timing-profile.ts`](../src/server/modules/jobs/timing-profile.ts) when `NODE_ENV=test` (unless `FEYLORE_JOB_TIMING=production`). Not admin settings.

| Knob | Production | Test (conservative) |
| --- | --- | --- |
| Polling | 0.5s | 0.5s (pg-boss minimum; shorter values are rejected) |
| Reconcile | 1000ms | 250ms |
| Lease | 15s | 5s |
| Heartbeat | 1000ms | 200ms |
| Retry backoff | up to 60s | 50–250ms |

Keep dedicated recovery coverage under production timing (`FEYLORE_JOB_TIMING=production`) so shortened leases cannot hide recovery defects. Acceptance confirmed fence/recovery suites pass under production timing; the shortened lease profile remains unsuitable alone for claiming recovery correctness.

## Measuring improvement

Record both:

1. **Wall-clock** of the aggregate required path for representative PRs
2. **Total runner-minutes** (sum of job durations) — parallel jobs can improve wall-clock while increasing runner cost

Baseline before this change: five always-on jobs (Quality, Frontend, Backend, API & Database, Docker) on every PR. After: docs/frontend-only PRs skip inapplicable heavy jobs; shared-infra PRs remain full.

Local acceptance evidence (2026-12-12) is in [ci-baseline-notes.md](ci-baseline-notes.md). Comparable **GitHub Actions** wall-clock and runner-minute deltas remain pending the first PR run with change-aware selection; do not claim CI improvements from local suite timings alone.

## Acceptance status (Waves A–B, 2026-12-12)

| Check | Result |
| --- | --- |
| Disposable Postgres + full integration | 1000 passed / 9 failed (Windows/backup/timeout disposition; see baseline notes) / 42 skipped |
| Disposable Postgres + API integration | 718 passed / 3 failed (Windows backup-only) / 0 skipped |
| Targeted concurrency/auth/defer/recovery | Production timing 32/32; shortened timing still races fence |
| Aggregate outcomes (success/fail/cancel/skip/unexpected skip) | Unit coverage green |
| Change-aware selection matrix | Unit coverage green (docs, frontend, domain, ingestion, shared, deps, deleted, renamed, unknown) |
| Superseded PR cancel + optional workflow independence | [`scripts/ci/verify-workflows.mjs`](../scripts/ci/verify-workflows.mjs) |
| Full integration / resilience / browser | Independently requestable; benchmarks/stress manual, unscheduled |
| Quality gates | typecheck, lint (0 errors), format (changed sources), `db:check`, build |

## Harness notes (Wave B3)

- Prefer [`tests/helpers/wait-for.ts`](../tests/helpers/wait-for.ts) over fixed sleeps.
- Reuse immutable fixtures; avoid repeated FFmpeg generation where practical.
- Remaining local overhead: per-file fixture/worker lifecycle, FFmpeg/video fixtures, 30s disk-exhaustion timeouts, graceful worker shutdown, pg-boss 500ms poll floor — track for Wave D, not production throughput work.
- Flagged for later Wave D (do not remove coverage yet): overlapping full-pipeline cases across `ingest-pipeline`, `ingest-filesystem`, `ingestion-storage-*`, and format-matrix suites that re-exercise identical publication paths.

## Branch protection

Require the stable aggregate check name **`CI / CI required`** (and CodeQL as before). Do **not** require individual optional jobs or Performance. This is a **repository administrator** change and is not applied by this commit.
