# CI infrastructure backlog

## CI stabilization hosted acceptance — COMPLETE

- [x] Submit and merge [PR #76](https://github.com/feylore-media/feylore/pull/76) through the normal PR path after all checks passed.
- [x] Pass the complete PR matrix, including SQL lint, populated migration upgrade, shelf integration, and ingestion media/storage (279/279 tests).
- [x] Run final nightly on merged `develop` commit `c7870243dded91ca42c95b5fa180d0deb2f545d3`; all 11 applicable non-Docker checks and the independent image candidate passed, then publication succeeded.
- [x] Verify AMD64/ARM64 readiness on ports 3000/3001, informational vulnerability reports, successful secret scans, stale-SHA preflight, exact digest promotion to both tags, SBOM/provenance inspection, and retained test-report/diagnostic artifacts.
- [x] Correct workflow summary quoting and sample PostgreSQL activity across isolated test databases in PR #77; its complete hosted CI matrix passed before merge.
- [x] Record final ingestion duration and diagnostics. Historical Nightly #23 predates PRs #74/#75 and remains unexplained; current workload duration is not asserted as its definitive cause.

See [CI stabilization acceptance report](ci-stabilization-acceptance.md). Do not mark this backlog item complete from local static checks.

Authoritative product scope remains in [V1-SCOPE.md](V1-SCOPE.md). This document tracks the CI checks restructure initiative.

## Waves and acceptance

| Wave | Scope | Acceptance |
| ---- | ----- | ---------- |
| A — Repair | Baseline green; Dependabot classified; PostgreSQL major ignore | Existing baseline green; Dependabot failures classified |
| B — Split | Five CI jobs; validated test partitions | Independent CI jobs and permanent partition validation |
| C — Improve | Shared setup, caching, reports, timeouts, format fix | Shared setup, reports and timeouts without masking failures |
| D — Reconcile | Eight known integration failures | Failures resolved with evidence; no weakened assertions |
| E — CodeQL | Advanced setup prepared | Workflow ready; default-to-advanced transition documented |
| F — Enforce | Branch protection (manual, after GitHub proof) | Required after green source PR, green Dependabot PR, and deliberate-failure proof |
| G — Performance | Manual benchmark workflow | Manual, nonblocking; no committed datasets; no thresholds |

## Wave A — Repair (2026-12-11)

### Local baseline

| Check | Result |
| ----- | ------ |
| `pnpm typecheck` | Pass |
| `pnpm lint` | Pass (0 errors, 23 known warnings) |
| `pnpm test:unit` | Pass (79 files, 492 tests, 0 skipped) before partition split |
| `pnpm db:check` | Pass (94 migration journal entries) |

### Dependabot configuration

- Docker `postgres` major updates are ignored (`version-update:semver-major` only).
- PostgreSQL 16 minor and security updates remain eligible.
- Tuesday schedule and independent major-version npm PRs are unchanged.

### Open Dependabot PR disposition

Compatible / rebase-eligible (CI previously passed on a later run, or only failed during the Dec 8–10 broken `develop` unit baseline):

| PR | Package | Notes |
| -- | ------- | ----- |
| 23 | react group | Latest CI pass |
| 31 | typescript/tsx group | Latest CI pass |
| 41 | vitest 5.1.2 | Latest CI pass on the PR check surface; treat major as dedicated compatibility if Vitest 5 breaks scripts |
| 59 | `@solar-icons/react` 2.8.0 | Latest CI pass |
| 48–52 | GitHub Actions bumps | Failed on Dec 8 during broken `develop` baseline; rebase to verify |
| 28 | pg group patch | Failed on Dec 8 baseline; rebase to verify |
| 30 | i18n detector | Failed on Dec 8 baseline; rebase to verify |
| 32 | eslint group | Failed on Dec 8 baseline; rebase to verify |
| 44 | drizzle-kit | Failed on Dec 8 baseline; rebase to verify |
| 53–55 | radix, jose, email | Failed on Dec 8 baseline; rebase to verify |
| 58 | concurrently 10 | Failed on Dec 8 baseline; rebase to verify |
| 24 | vite group | Failed on Dec 8 baseline; rebase to verify |
| 26 | fastify group | Failed on Dec 8 baseline; rebase to verify |

Dedicated compatibility PRs (real API/type breakages; do not land via Dependabot alone):

| PR | Package | Failure evidence |
| -- | ------- | ---------------- |
| 60 | pg-boss 10 → 12 | No default export; callback parameter types |
| 56 | cron-parser 4 → 5 | `parseExpression` removed |
| 25 | Readium group | Navigator listener type mismatch in `EpubReadiumAdapter.ts` |
| 57 | music-metadata 11 → 13 | Major; dedicated compatibility |
| 39 | `@fastify/static` 10 → 11 | Major; dedicated compatibility (check currently green — still treat as major) |
| 38 | i18next 26 → 27 | Major; dedicated compatibility |
| 41 | Vitest 4 → 5 | Major; dedicated compatibility even if a check passed |

Ignored until intentional database upgrade:

| PR | Package | Notes |
| -- | ------- | ----- |
| 47 | postgres 16 → 19 | Stack is PostgreSQL 16; Dependabot ignore added |

### Dependabot `security_update_not_possible` (run 48514935780)

The Dependabot security job reported `security_update_not_possible` for transitive packages (esbuild, brace-expansion, fast-uri, glob, minimatch, serialize-javascript, shell-quote, terser, zod, tar, uuid). Several are pinned by `@storyteller/ghost-story@0.3.5` (zod via openai, tar, uuid via speech SDK). This is a Dependabot updater limitation for constrained transitive upgrades, not a Feylore CI secret or token failure. Recorded for follow-up; not addressed in this initiative.

## Wave B — Split (2026-12-11)

- Five parallel jobs in [.github/workflows/ci.yml](../.github/workflows/ci.yml): Quality, Frontend, Backend, API & Database, Docker.
- [tests/partitions.ts](../tests/partitions.ts) is the single source of truth.
- Frontend unit tests that import `src/web` live under `tests/web/` (directory-derived partition after review).
- Permanent guard: [tests/test-partitions.test.ts](../tests/test-partitions.test.ts).
- Nightly calls CI with `docker: false` so its own image job remains the Docker publisher.

## Wave C — Improve (2026-12-11)

- Shared setup: [.github/actions/setup/action.yml](../.github/actions/setup/action.yml) (pnpm from `packageManager`, Node 26, frozen install, optional archive reader).
- Formatting: [scripts/check-format-changed.mjs](../scripts/check-format-changed.mjs) now matches `.ts`/`.tsx`/`.js`/`.jsx`, fails on issues, and honors `GITHUB_BASE_REF` / `GITHUB_EVENT_BEFORE`.
- Full-tree Prettier currently fails on **919 files**. `FORMAT_CHECK_MODE=all` is supported but not enabled in CI until a dedicated format commit. Follow-up below.
- Test reports: Vitest `github-actions` + JUnit + JSON; [scripts/write-test-summary.mjs](../scripts/write-test-summary.mjs) never exits non-zero; artifacts upload with `if: always()`.
- Job timeouts and PR concurrency cancellation are set.

## Wave D — Reconcile (2026-12-11)

See [todo.md](todo.md) Wave D evidence. Fixture fixes only; production visibility unchanged.

## Wave E — CodeQL transition

Prepared locally:

- [.github/workflows/codeql.yml](../.github/workflows/codeql.yml) — PR/push to `develop` and `main`, weekly schedule, manual dispatch; `security-extended`; `build-mode: none`; no workflow path filters.
- [.github/codeql/codeql-config.yml](../.github/codeql/codeql-config.yml) — source `paths-ignore` only (`dist`, `node_modules`, `tests/visual-baseline`, minified JS).

Manual steps (admin token required):

1. Observe CodeQL default setup on the source-changing restructure PR (analyze vs skip). Record the result.
2. Disable CodeQL default setup in repository settings.
3. Re-run the PR so advanced `codeql.yml` runs.
4. Confirm a real analysis upload, not merely a green check:

```bash
gh api "repos/feylore-media/feylore/code-scanning/analyses?ref=refs/pull/N/merge"
```

## Wave F — Enforce checklist (manual)

1. Green run on the restructure PR (source-changing).
2. Green run on one compatible Dependabot PR rebased onto the restructure branch.
3. Throwaway branch: intentional failing test in each partition (web unit, server unit, backend integration, API integration); only the matching job fails; discard the branch.
4. Apply [the `develop` required-CI ruleset](../.github/rulesets/develop-required-ci.json) so merges require pull requests and **`CI / CI required`**. Do **not** require individual optional jobs or Performance. See [CI-EFFICIENCY.md](CI-EFFICIENCY.md). The ruleset is prepared; GitHub administrator authentication is still needed to activate it.

## Wave G — Performance (2026-12-11)

- Manual-only [.github/workflows/performance.yml](../.github/workflows/performance.yml) (`workflow_dispatch`, one-shot per dispatch; no PR auto-repeat; no default schedule).
- Default size smoke **1000**; larger sizes remain requestable. Preset label input is recorded for workload context.
- Records elapsed time, throughput, per-stage mean/p95 (already emitted by the benchmark), peak RSS, queue maxima, database growth, bundle analysis, commit SHA, dataset size and runner configuration.
- Dataset lives under `$RUNNER_TEMP` and is discarded. No thresholds. Outside branch protection.

## Wave H — Change-aware CI efficiency (2026-12-12)

- Centralized selection: [`scripts/ci/select-checks.mjs`](../scripts/ci/select-checks.mjs) + shared rules in [`src/shared/ci-select-checks.ts`](../src/shared/ci-select-checks.ts); unit coverage in [`tests/ci-select-checks.test.ts`](../tests/ci-select-checks.test.ts).
- Aggregate required check: `CI / CI required` via [`scripts/ci/aggregate-required.mjs`](../scripts/ci/aggregate-required.mjs).
- Workflow independence sanity: [`scripts/ci/verify-workflows.mjs`](../scripts/ci/verify-workflows.mjs).
- Policy and measurement notes: [CI-EFFICIENCY.md](CI-EFFICIENCY.md), [ci-baseline-notes.md](ci-baseline-notes.md).
- **Acceptance (local, 2026-12-12):** disposable Postgres; full integration 1000 pass / 9 fail (Windows backup + pre-existing timeouts); API integration 718 pass / 3 fail (Windows backup-only); production-timing targeted recovery 32/32; selection/aggregate/quality gates green. Comparable Actions wall-clock/runner-minute deltas still pending first PR.
- Production ingestion performance remains a separate measurement-gated stream; not a prerequisite for closing CI efficiency.
- **Admin action still required:** set branch protection on `develop` to require `CI / CI required` (and CodeQL); do not require Performance or other optional jobs.

## Wave I — CI restructuring Waves A–E (2026-12-16)

Implemented and committed independently across five waves (local validation complete; hosted GitHub Actions acceptance explicitly pending authorized push):

- **Wave A — Repair CI & native PostgreSQL 16:**
  - Pinned CI, Nightly, and Performance to `ubuntu-24.04` and replaced `services: postgres:16-alpine` with [`.github/actions/setup-postgres/action.yml`](../.github/actions/setup-postgres/action.yml) (native PG 16 server + client version verification; zero PostgreSQL Docker Hub pulls).
  - Guarded all `if: always()` `write-test-summary.mjs` steps against pre-checkout failures and added top-10 slowest test file reporting.
  - Extended [`scripts/ci/verify-workflows.mjs`](../scripts/ci/verify-workflows.mjs) to validate all local script/action references and zero `postgres:` image pulls.
  - Enabled CodeRabbit automatic PR labeling in [`.coderabbit.yaml`](../.coderabbit.yaml) reconciled with existing repository labels; deterministic CI selection remains authoritative.
- **Wave B — PostgreSQL SQL quality (`pnpm lint:sql`):**
  - Pinned and cached `pglast==7.25`, `sqlfluff==4.6.0`, and `squawk-cli==2.75.0` via [`scripts/ci/requirements-sql.txt`](../scripts/ci/requirements-sql.txt) and [`.github/actions/setup-sql-tools/action.yml`](../.github/actions/setup-sql-tools/action.yml).
  - Added `.sqlfluff` (`dialect = postgres`), `.squawk.toml` (`pg_version = "16.0"`), SHA-256 historical migration baseline (`scripts/sql-lint-baseline.json` for committed migrations), extended `scripts/check-postgres-sql.py` for static TS SQL, and added `sql-quality` CI job + `tests/sql-lint.test.ts`.
- **Wave C — Backend CI decomposition:**
  - Split backend checks into parallel jobs: `backend-unit`, `db-migrations`, `integration-core`, `integration-media`, `integration-user`, `integration-ingestion-core`, `integration-ingestion-media`, and dedicated `integration-recovery` (`FEYLORE_JOB_TIMING=production`).
  - Added fresh + idempotent migration validation and populated snapshot-to-head upgrade test ([`tests/populated-migration-upgrade.test.ts`](../tests/populated-migration-upgrade.test.ts)).
  - Preserved strict partition uniqueness with explicit production-timing rerun accounting in [`tests/test-partitions.test.ts`](../tests/test-partitions.test.ts) and preserved `CI / CI required` aggregate enforcement across all 12 jobs.
- **Wave D — Harness isolation & concurrency benchmark:**
  - Added PostgreSQL advisory lock around `CREATE DATABASE ... TEMPLATE` and per-file isolated filesystem roots in [`tests/helpers/isolate-test-database.ts`](../tests/helpers/isolate-test-database.ts), with teardown cleanup in [`tests/helpers/require-test-database.ts`](../tests/helpers/require-test-database.ts).
  - Kept default `fileParallelism: false`; added `FEYLORE_TEST_WORKERS` opt-in and [`scripts/ci/benchmark-harness.mjs`](../scripts/ci/benchmark-harness.mjs) for 1/2/4-worker benchmarking + [`tests/harness-isolation.test.ts`](../tests/harness-isolation.test.ts).
  - Added setup elapsed-time logging in [`.github/actions/setup/action.yml`](../.github/actions/setup/action.yml).
- **Wave E — Acceptance & docs:**
  - Updated [CI-EFFICIENCY.md](CI-EFFICIENCY.md), [ci-baseline-notes.md](ci-baseline-notes.md), and this backlog.
  - **Hosted GitHub Actions acceptance:** Pending authorized push (no push, publish, or tag performed).

## Follow-ups

- Fill Actions before/after wall-clock and runner-minutes in [ci-baseline-notes.md](ci-baseline-notes.md) from comparable PR runs.
- One-time `pnpm format` commit for the 919 unformatted files, then enable `FORMAT_CHECK_MODE=all` for schedule/dispatch/workflow_call Quality runs.
- Synthetic-record benchmarks for pagination, shelves and frontend rendering (not stubbed).
- Do **not** add a weekly performance schedule by default; keep requestable only.
- OpenAPI generation and contract validation (out of this initiative).
- Dedicated compatibility PRs listed above.
- Close or rebase Dependabot PR 47 after the postgres major ignore is merged.
- Wave D harness: reduce fixture/worker/teardown overhead and overlapping full-pipeline cases without cutting coverage prematurely.
