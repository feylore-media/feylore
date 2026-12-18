# CI and test architecture review — analysis

Date: 2026-12-18. Scope: architecture and test audit accompanying the approved CI overhaul. Workflow architecture is implemented on commit `7283bc90a2d31537128c48972e1920bb59641873` and pushed to branch `ci/layered-validation-release-integrity`; it is not hosted-validated because the GitHub API credential is invalid and the configured proxy refuses API access. The audit combines the hosted report bundle from nightly run [50217851681] (1,905 primary assertions across 257 files plus 10 production-timing recovery reruns)(https://github.com/feylore-media/feylore/actions/runs/50217851681), successful final hosted nightly summary [50226832618](https://github.com/feylore-media/feylore/actions/runs/50226832618), local unit validation, and a supplemental local PostgreSQL 16 ingestion-media run.

## Executive recommendation

Adopt a layered, dependency-aware validation policy (option 3 below), with a fast changed-area PR gate, a lightweight develop push gate, a comprehensive nightly compatibility/recovery matrix, and full validation plus exact multi-platform candidate promotion for stable releases. Keep unknown/shared-infrastructure changes conservative. Preserve the migrated-template/per-file clone database harness. Do not make the 1/2/4-worker change until a PostgreSQL 16 benchmark is run on hosted Linux.

The layered, dependency-aware architecture was approved and implemented. Hosting a PR run, enforcing branch protection, and measuring post-change trigger costs remain acceptance items; implementation alone does not establish those hosted outcomes.

## Evidence and limits

- Local unit evidence: the pre-overhaul audit run passed 707/707 tests in 113 files (51.84s); the implementation branch unit run passed 712/712 in 114 files (30.16s). The extra file and five assertions are the selector range coverage added for this change. The hosted baseline contains 707 unit assertions in 113 primary files.
- Successful final hosted Nightly #50226832618: overall 32m08s. Ingestion media/storage 26m49s job / 26m17s Vitest; ingestion core/workers 7m14s. SQL quality 27s, migration integration 46s, media integration 3m34s, user integration 1m52s, core integration 2m26s, frontend 1m13s, backend unit 1m05s, recovery timing 1m22s, quality 39s, selector 29s, image candidate 8m30s and publish 3m42s. These job durations overlap, so total elapsed is not their sum.
- Nightly ingestion media report: 279/279 assertions across 16 files. Per-file durations: native archives 3.86m, storage independence 3.11m, local domains 2.89m, groups 2.78m, video 2.67m, automatic groups 2.60m, conversion 2.14m, transfer recovery 1.43m, watched media 1.36m, transport .95m, storage policies .78m, audio artwork .75m, indexed domains .46m, reporting .09m, profile snapshot and module eligibility below .01m.
- Slowest individual assertions in that report: conversion “already-compliant EPUB 3 / Media Overlays” 24.8s; killed conversion owner recovery 24.5s; coordinated TTRPG publication recovery 18.4s; multipart TV publication 16.2s; multipart movie publication 16.2s; late group companion attachment 16.2s; TTRPG group publication 16.2s; podcast coordinated recovery 15.2s; audiobook publication recovery after-finalization 15.0s; hash-disabled storage reassociation 14.9s.
- The ingestion report explicitly stubs global fetch to fail (“Conversion acceptance is offline”), so its validation path has no external network dependency. The fixture uses generated media and actual local conversion/validation/decoder operations. This is evidence for those files only, not every integration suite.
- Routine CI emits test JSON/JUnit artifacts for seven days; the ingestion-media runner additionally preserves verbose partial logs and PostgreSQL/process diagnostics on timeout. A complete hosted JSON bundle for all primary partitions plus the separate recovery rerun is available from nightly run 50217851681; it covers 257 unique primary files and 1,905 passing primary assertions. The recovery job adds 10 executions from two files already represented in their primary partitions. The later final nightly 50226832618 confirms all partitions but its complete per-file bundle was not retained locally.
- Final nightly sampled 13 active isolated DB names, not the total number created. Integration setup creates a migrated template per Vitest run and clones it per test file; default worker count is one. Local 1/2/4-worker benchmark of the migration partition completed at 35.02s / 23.06s / 17.37s; template initialization was 2.105s / 2.120s / 2.097s and average clone time 80ms / 98ms / 164ms. These are Windows + Docker timings. Hosted 1/2/4 worker measurements across core, media and ingestion partitions are still required.
- Docker Desktop became available and a disposable local PostgreSQL 16 container was used for supplemental measurements. The hosted Linux/PostgreSQL worker benchmark is still outstanding. The local Windows run is not a substitute for it. GitHub API access remains unavailable because the CLI token is invalid and the configured proxy refuses API connections.
- Nightly #23’s original timeout cause remains historically unresolved. A later successful run is not evidence that the old failure was a hang, contention, leak, network dependency or workload regression.

## What the 257-file inventory establishes

`tests/partitions.ts` maps 257 primary files: 113 unit, 8 migration integration, 32 core integration, 42 media integration, 30 user integration, 16 ingestion core and 16 ingestion media. The dedicated recovery job reruns two of those files with production timing, so it is additional execution rather than two additional unique files. There are also opt-in acceptance/workload tests outside the 257-file normal matrix.

The checked-in machine-readable inventory is [CI-TEST-INVENTORY.json](CI-TEST-INVENTORY.json) and [CI-TEST-INVENTORY.csv](CI-TEST-INVENTORY.csv). Its fields include path, current partition, classification, DB/filesystem requirements, separate worker and subprocess flags with source evidence, wall-clock-wait/media-processing signals, test titles, hosted test count and duration, overlap-review status, disposition and rationale. Hosted per-file test counts and file durations are present for all 257 files using the archived successful nightly report bundle 50217851681. The JSON also records a local supplemental result for all 16 ingestion-media files; those Windows/Docker measurements are separately identified from hosted metrics.

The inventory includes every test name, behavior, separate worker/subprocess requirements, resource flags, class, current partition, hosted count and duration, overlap-review status, disposition and rationale. Requirements are classified at test-file level from partition ownership and source usage, not asserted as true for every test case in that file. The dispositions are conservative proposals rather than removals: the source review identified schedule moves and cheaper-layer candidates but did not establish a guarantee-equivalent replacement for any assertion. The higher-risk individual test consolidation decisions remain reviewable.

## Substantive reduction candidates (proposals; preserve confidence)

1. **Move broad media-format cross-products from PR to nightly compatibility.** `tests/ingestion-watched-media.test.ts` builds the cross-product of media cases with watch/ZIP/RAR/7z discovery; all 28 parameter cases run the actual watcher and archive path. Keep a small representative set in PR (all security relevant archive handling and at least one direct-watch + archive path for major work families), and run the full cross-product nightly. This is a schedule move, not assertion deletion. Preserve full domain-specific publication assertions in the nightly compatibility job.
2. **Partition native archive compatibility from archive security.** In `tests/ingestion-native-archives.test.ts`, retain malformed/encrypted/multivolume/path traversal, memory-ceiling and cancellation/process-closure cases on every relevant PR. Move only redundant successful format/container permutations to nightly after compiling the exact input/output coverage table. Do not remove format coverage; this requires explicit mapping to formats and archive families before implementation.
3. **Reduce repeated full-pipeline success setup only where behavior is unitable.** The expensive conversion suite runs end-to-end conversion/validation. Keep at least one real EPUB conversion through the pipeline and real `epubcheck`; move pure policy decisions (already-compliant skip, format/target selection, schema validation) to unit/service tests only after those contracts are directly tested there. Preserve the existing Media Overlays/resources, source retention, invalid-output rejection, optional/required failure, timeout/cancel, read-only source, and killed-owner/capacity guarantees. No candidate was proven redundant from available evidence.
4. **Do not collapse distinct crash windows.** Group and transfer recovery cases at after-finalization/during-publication/after-publication protect different durable boundaries. Retain them, but profile and reduce repeated context/worker bootstrapping only if tests remain isolated and each crash boundary remains independently asserted.
5. **Do not remove whole test files solely due runtime.** The slowest files protect distinct media formats, domain identity, storage safety and crash recovery. Optimize fixture construction and classify high cost cases into compatibility/nightly only after assertion coverage matrix review.
6. **Wall-clock polling is present in ingestion tests.** Examples: `ingestion-conversion.test.ts` polls every 75ms up to 70s; `ingestion-native-archives.test.ts` loops at 100ms; watched media uses `vi.waitFor`. Replace only where the worker exposes deterministic IPC/event/DB state transitions; bounded polling remains appropriate for real cross-process integration. Record polling time separately from process CPU/decoder time.

No specific test was recommended for outright removal: the available evidence does not establish obsolete behavior or duplicate assertions. The meaningful first reduction is moving compatibility matrix cases out of PR/develop cadence while retaining them nightly, and replacing repeated full-pipeline tests with cheaper layer tests only after proof of equivalent guarantees.

## Test-layer proposal

- **Unit:** deterministic parsing, policy, formatting, state transitions, schema validation, pure permission/selection logic; no PostgreSQL, real network or subprocess. Keep fast and broad.
- **Contract/service:** API schemas and service ports, metadata/provider contracts, SQL boundaries and job payloads; fake external systems and clocks, real DB only where SQL constraints matter.
- **Focused integration:** auth/privacy/ownership, authorization-aware file access, transaction/integrity, migration upgrade, queue durability, cross-process fencing and storage safety on isolated Postgres and temp roots.
- **Compatibility:** actual 7zz/RAR/7z formats, EPUBCheck/conversion, representative audio/video parsing and source-retention; full matrix nightly, security-critical negatives in PR.
- **Recovery:** exact kill/restart boundaries with durable DB assertions, selected standard timing plus production timing nightly/release.
- **Acceptance/E2E:** end-user browser flows opt-in per PR and scheduled/nightly smoke where reliable.
- **Stress/performance:** workload 1k/10k/100k and bundle profile scheduled/manual; keep thresholds separate from deterministic correctness gates unless a stable regression threshold is defined.

Do not use transaction-wrapped fixtures for child-process integration that must observe committed state. Preserve per-file DB and filesystem isolation. The current migrated-template foundation is adequate; benchmark it before redesigning.

## CI architecture alternatives

| Approach | PR feedback | Develop push cost | Regression confidence | Risks |
|---|---|---|---|---|
| A. Optimize current | Change-aware PR; selected tests | Full matrix each push | High and immediate | Duplicate PR subset after merge; nightly repeats full matrix; slow ingestion blocks each develop push |
| B. Fast PR + fast develop, comprehensive nightly | Fast selection | Fast selected checks | Broad daily, slower detection window | A regression can sit until nightly; needs enforced PR checks, dependable nightly alerting and full release gate |
| C. Layered dependency-aware validation (recommended) | Unit/contract plus impacted integrations; conservative shared/unknown | Same path-aware checks, no second full matrix | Nightly full compatibility/recovery; release full suite | Requires accurate tags/ownership and keeping nightly green; misclassification risk mitigated by unknown-to-broad fallback |

### Recommended matrix

| Trigger | Required work |
|---|---|
| PR | Always static quality + test partition invariant + affected unit/contract tests. Changed backend domain: its focused DB integration. Shared DB/auth/jobs/storage/permissions, dependencies, migration, selector/config or unknown paths: all relevant integration partitions. Keep critical security/authorization/migration checks PR-required. Docker candidate only for packaging/runtime/dependency changes and release gate, unless explicit need justifies every PR build. |
| Develop push | Same dependency-aware matrix on merged result; no redundant unconditional full run. Run a small startup/readiness smoke when deploy/runtime components changed. |
| Nightly | Full primary matrix, full archive/media compatibility cross-product, production-timing recovery and both architecture image validation. Keep performance/stress separate weekly or manual if it would destabilize nightly; publish only after blocking validation and secret scans. |
| Stable release | Full tests plus exact multi-arch candidate test/scan and promotion of its digest; do not rebuild after scan. |

This keeps a full nightly build and issue-discovery role without making every merge push repeat all tests. It assumes branch protection enforces the PR aggregate and nightly failures alert an owner.

## Selector review

The selector and unit cases cover docs-only, web/theme, shared modules, individual ingestion, media, user, core, schema/migration, package lock, rename/delete and unknown paths. Behavior is intentionally broad for shared infrastructure and unknown backend modules. Representative output is directly asserted in `tests/ci-select-checks.test.ts`.

- Docs: quality only.
- Theme/frontend component: quality + frontend.
- Individual media/user/core module: quality + SQL + server unit + matching integration partition.
- Ingestion/worker: quality + SQL + server unit + ingestion core/media/recovery.
- Shared DB/config/security/jobs or workflow: all routine jobs, including Docker.
- Schema/migration and dependencies: broad full matrix.
- Deployment/container packaging: adds Docker; an unmatched path falls back broad.

Main risks are hand-maintained regex drift as modules are added, and conservative shared classifications that may over-select. Prefer explicit ownership/test tags generated from a single module manifest in a later change, with selector contract fixtures for representative paths. Retain unknown-to-broad behavior. For deploy/package directories not explicitly recognized, confirm they select all by unknown fallback rather than a narrow result.

## Cost/savings estimates

Measured final nightly elapsed is 32m08s. Approximate sum of listed per-job durations is 60.2 runner-minutes, because jobs execute concurrently; this sum is an approximate runner-resource proxy, not billed minutes (GitHub rounding/VM overhead may differ). The 26m49s ingestion-media runner is about 45% of that approximate total. Image candidate plus publish use about 12m12s in parallel with CI.

- Moving the broad compatibility matrix off PR/develop and into nightly reduces duplicate test invocations, but exact savings require per-file PR matrix frequency and worker/setup attribution.
- A change-aware develop matrix can avoid roughly one full matrix per push; expected savings scale with number of pushes and selected suites. No dollar or runner-hour estimate is asserted without billing/job history.
- Sharding could reduce wall time but may increase runner-minutes and DB pressure. The measured local Windows migration partition took 35.02s / 23.06s / 17.37s at 1/2/4 workers, but this does not estimate Linux runner scaling or prove safe worker concurrency for long suites.
- Unit suite current wall is 51.84s; moving additional deterministic logic out of integration would likely save runtime, but only after implementation and hosted measurement.

## Separate operational findings

1. **Stable release integrity:** implemented on the architecture branch: build one multi-platform OCI candidate, smoke both architectures, scan and promote its exact digest, then verify tags and attestations. Hosted validation on this branch remains pending.
2. **Branch protections:** a ruleset payload requires pull requests and the CI aggregate on `develop`; it has not been applied remotely. Apply and verify it with repository administrator credentials.
3. **Documentation:** CI selection, nightly/release responsibilities and test inventory are documented in `CI-EFFICIENCY.md`, `CI-TEST-ARCHITECTURE-REVIEW.md` and the machine-readable inventory.
4. **Action deprecations:** the prior final hosted nightly had no deprecated Node 20 runtime warning; an `actions/download-artifact@v7` Buffer deprecation notice was separate. Recheck the architecture branch hosted run before closing this item.

## Phase status and acceptance plan

1. **Implemented on branch:** change-aware PR/develop selection, full-validation override, full nightly matrix, nightly failure summary, and exact multi-platform release candidate promotion. The PR is not hosted-validated yet.
2. **Inventory complete:** [CI-TEST-INVENTORY.json](CI-TEST-INVENTORY.json) and [CI-TEST-INVENTORY.csv](CI-TEST-INVENTORY.csv) cover all 257 files with hosted counts/durations, declared behaviors and disposition rationale. Seven ingestion-heavy files have specific retained-guarantee review; one complete compatibility cross-product is proposed to move to nightly with no assertion deletion.
3. **Hosted profiling pending:** run PostgreSQL 16 1/2/4 workers on core, media and ingestion on GitHub Linux. Capture template migration, cloning/teardown, app/worker boot, fixture generation, media execution, queue wait, CPU runner-minutes and total wall time. Keep the existing migrated-template database foundation.
4. **Test reduction proposal only:** review and approve per-case compatibility schedule moves and cheaper deterministic layers against explicit retained-coverage mappings before changing test placement or assertions. Compare counts, elapsed time, runner-minutes and layer guarantees.
5. **Implemented / operational activation pending:** branch ruleset payload, CI documentation and release candidate promotion are committed. An administrator must apply the ruleset; remote required-check enforcement is not yet verified.
6. **Hosted acceptance pending:** create the architecture PR through GitHub, run the full hosted matrix, merge through required checks, and run nightly on the combined develop commit. Verify both platform image digests, tags and attestations there.

## Unresolved evidence

- Hosted report bundle 50217851681 provides count/duration for all primary files. Assertion-level overlap analysis remains incomplete for most non-ingestion files; the inventory marks those comparisons as unverified rather than calling them redundant.
- Template migration, per-file clone/teardown, app/worker startup, fixture generation, CPU conversion, queue wait, DB time and cleanup have not been separately measured on hosted Linux.
- External network activity was inspected for conversion and explicitly disabled there, but not instrumented across all 257 files.
- Current successful nightly proves completion, not the historical reason Nightly #23 timed out.
- No test removals have been implemented. User authorization permits test removal, consolidation and replacement as audit outcomes, but each specific decision still requires explicit coverage mapping and review.

### Latest hosted assertion totals

| Partition | Passed | Failed/skipped | Files | Evidence |
|---|---:|---:|---:|---|
| Frontend unit | 185 | 0 | 29 | Final nightly job summary |
| Backend unit | 522 | 0 | 84 | Final nightly job summary |
| Migration integration | 12 | 0 | 8 | Final nightly job summary |
| Core integration | 246 | 0 | 32 | Final nightly job summary |
| Media integration | 339 | 0 | 42 | Final nightly job summary |
| User integration | 214 | 0 | 30 | Final nightly job summary |
| Ingestion core/workers | 108 | 0 | 16 | Final nightly job summary |
| Ingestion media/storage | 279 | 0 | 16 | Final nightly JSON artifact |
| Production timing recovery rerun | 10 | 0 | 2 rerun files | Final nightly job summary |

The 257 unique primary files report 1,905/1,905 passed assertions; the recovery job reruns 10 assertions, for 1,915 successful executions total. The local unit run independently reproduced the 712/712 assertion total (114 files). The final nightly summary supplies the later overall and ingestion-duration acceptance values. The supplemental local ingestion-media run completed 277/279 assertions in 38m31s; the two timeouts are documented below.

## Supplemental local PostgreSQL 16 diagnostics — 2026-12-18

A disposable Docker Desktop PostgreSQL 16 container was used. It was stopped and removed after the run. This is Windows-local evidence, not hosted Linux acceptance.

| Measurement | Result |
|---|---|
| Migrated template initialization, migration partition benchmark | 2.105s / 2.120s / 2.097s at 1 / 2 / 4 workers |
| Average isolated database clone | 80ms / 98ms / 164ms at 1 / 2 / 4 workers |
| Migration partition wall time | 35.02s / 23.06s / 17.37s; 12 tests passed each |
| Ingestion media/storage | 16 files, 279 assertions, 277 passed / 2 failed, 38m31s elapsed |
| Worker, app and fixture timing | Not separately attributed in this local whole-suite run; existing timing output measured template clone only |

The two local failures were: (1) `ingestion-conversion.test.ts`, “skips already-compliant EPUB 3 and preserves existing Media Overlays when conversion is selected”, which waited beyond the test's 70-second `until()` bound for completion; (2) `ingestion-storage-policies.test.ts`, “archives originals with verified evidence while preserving the original source”, which exceeded Vitest's 30-second per-test limit. The successful hosted nightly passed all 279 assertions, including both cases. The local output does not establish whether either timeout was caused by a defect or Windows/Docker workload variance; no timeout was raised and no assertion was weakened.

The local fifteen slowest assertions ranged from 83.09s to 19.14s; the 83.09s compliant-EPUB case and 30.01s storage-retention case are the two failures above. Next slowest were killed conversion-owner recovery (29.83s), partial RAR decoder recovery (24.06s), partial 7z decoder recovery (23.74s), and coordinated TTRPG publication recovery (22.55s). Hosted Linux's slowest were 24.8s for the compliant EPUB case and 24.5s for killed conversion-owner recovery; the 16-file suite completed in 26m17s Vitest / 26m49s job time on final nightly. Both datasets support investigating common pipeline setup and queue polling, while keeping real processing and distinct recovery guarantees intact.

This run reports suite wall time and per-assertion wall duration. It did not collect runner CPU-minutes, database teardown, app startup, worker start/stop, fixture generation, per-stage filesystem cost, or polling wait totals. Those remain hosted-measurement requirements, not inferred values.

## Current acceptance state

The architecture commit has been pushed, but the required PR and post-change hosted validation were not created from this environment. `gh auth status` reports an invalid `esiana-bot` token; GitHub API calls fail because the configured proxy refuses connections to `127.0.0.1:9`. The branch compare link is [open CI architecture PR](https://github.com/feylore-media/feylore/compare/develop...ci/layered-validation-release-integrity?expand=1). Do not treat earlier PR #77/final nightly #50226832618 as validation of commit `7283bc9`; they validate the prior stabilization state. The historical Nightly #23 timeout remains a separate unresolved historical unknown.
