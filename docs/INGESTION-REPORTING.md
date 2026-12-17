# Publication, reports and exceptions

Functional ING-18 milestone following `374a0e5`, December 7, 2026. General scheduling, comprehensive maintenance and performance optimization remain separate work.

## Outcomes and settlement

Publication retains the existing fenced, transactional canonical records, membership, Files, Representations, search and publication intents. Ready items and incremental groups publish immediately; coordinated groups keep their existing transaction. Publication also records an idempotent, private `library.published` activity event in that transaction. It does not emit individual success notifications.

`ingestion_item_reports` projects the existing item, latest stage attempts, deferred jobs, child representations, enrichment and retention evidence. It is not an additional execution or batch state machine. All supported ingestion modules use this projection.

| Outcome | Meaning |
| --- | --- |
| Completed | Usable processing completed without outstanding optional work or unresolved requested failures. |
| Completed with deferred work | Publication completed; enrichment, alignment, reprocessing or an optional derivative remains pending. |
| Partial publication | A published item remains usable, but a requested operation fell back, failed, or requires retention/cleanup review. |
| Needs attention | Identity, destination, authorization or another prerequisite requires intervention. |
| Duplicate | Existing canonical content was reused according to the established identity policy. |
| Unsupported | Admission rejected an unsupported or unsafe input. |
| Failed | Processing failed without usable publication. |
| Cancelled | Existing cancellation evidence records requested cancellation. |

Active items have no final report outcome. Disabled and inapplicable conversion/enhancement are explicit skips. A conversion fallback is reported as a failed requested operation, while preserving its original durable checkpoint for recovery. Automatic enhancement distinguishes deferred publication from an unavailable capability. Enrichment remains an independent state. Cancellation is not an unresolved failure exception.

Both the existing batch endpoint and reports settle after discovery closes and required intake items settle. Optional converted/enhanced children remain counted and visible but cannot hold the batch open. Totals include all items, discovered/required subjects, processing, settled, published, source kinds, outcome totals and subjects with outstanding deferred work. Summary aggregates share one database statement/snapshot; the bounded item page updates independently during live ingestion. Deferred completion does not change the batch into an execution controller or trigger per-subject notifications.

## Authorized reports and export

Activity → Ingest contains batch reports with bounded polling and replaceable pages of 50 items. The API accepts integer limits from 1 through 100 and UUID cursors ordered by timestamp plus ID. It never sends an entire batch to the browser. Explicit pages do not require virtualization. Report links preserve the batch ID.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/v1/ingest/reports` | Owned batches, newest first, bounded cursor pagination. |
| `GET /api/v1/ingest/reports/:id` | Batch totals, grouped unresolved reasons and a bounded item page. Supports `exceptions=true` and a reason filter. |
| `GET /api/v1/ingest/items/:id/report` | Current item outcome, effective profile/processing/acquisition policy, stage evidence, canonical references, deferred work and source retention. |
| `GET /api/v1/ingest/items/:id/attempts` | Bounded stage history with job/execution correlation IDs, durations and safe reason codes. No raw checkpoints. |
| `GET /api/v1/ingest/reports/:id/export` | Bounded JSON or CSV export of the selected report page/filter. JSON includes the report; CSV supplies item summary columns. `X-Next-Cursor` indicates another page. |
| `POST /api/v1/ingest/exceptions/acknowledge` | Up to 100 owned items, with `dismiss` or `accept_partial`. Returns per-item applicability. |

Read operations require `ingest.read`; that existing permission grants system-wide activity visibility, including item reports and bounded stage-attempt history. Batch reports and exports remain owner-scoped. A requesting principal's own library holding, not the submitter's holding, controls canonical work/representation identifiers, canonical media URLs and destination storage IDs. System-wide visibility does not grant access to media bytes, destinations, or diagnostics. Recovery controls remain limited to the item owner or an administrator and are advertised only when currently valid; administrator action context is passed separately from submission ownership. Administrative diagnostics and storage destination discovery are separate permission-checked endpoints. Diagnostics remain administrator-only and include bounded source/destination path and job-log evidence with common credential forms redacted. User-facing activity never includes filesystem paths or raw job logs. Export excludes source paths, credentials, raw provider configuration, checkpoints and arbitrary error messages. CSV cells neutralize spreadsheet formula prefixes. Exports are private/no-store.

The dedicated Import Activity view projects execution status, issue owner/actions, media availability, source retention and playback compatibility separately. Retry, cancel and identity resolution actions are returned by the server only when valid. Identity resolution is advertised only for identification-stage ambiguity accepted by its endpoint. Failure classifications use the latest attempt per stage, so a successful retry supersedes an earlier stage failure. Pending cancellation is distinct from completed cancellation and remains visible until settled. The view does not acknowledge or hide unresolved issues. Add Media defaults to fixed server-enforced Quick Import and may submit a selected existing profile only after server-side authorization and compatibility validation. It does not accept arbitrary processing-policy overrides. Per-file destination candidates are authorized logical libraries and do not reveal storage paths.

`operation_failed` and `needs_attention` are not presented as success or relabeled away. Unknown failure causes are projected as `cause_undetermined`; durable stage `failureClass` values are exposed as safe classifications. `needs_attention` retains its issue state and a user/admin/system owner based on durable evidence. Stage skips remain visible as skips and do not enqueue enhancements.

Reports include source kind, initiator, batch/item IDs, profile version, effective processing and acquisition settings, latest stage reasons/durations, correlated jobs and attempts, published representation/storage IDs, enrichment, deferred operations, source retention/cleanup state, start/completion times and elapsed duration. Stage history preserves prior failures independently of the latest stage projection. Processing duration is the sum of the latest reported stage attempts; it is not total CPU time across historical retries.

## Exception actions

Exceptions group by durable actionable reason and can be filtered to one reason. Import retry delegates to the existing retry/enqueue path. Published items expose existing metadata, conversion, enhancement, organization and storage reprocessing. Enhancement uses the existing authorized companion selection operation. Authorized administrators can select an assigned managed destination for an additional copied representation; the worker rechecks authority and preserves the source. Group review exposes the existing declared-group retry operation. Metadata correction links to the owning Book interface.

Accepting a partial publication and dismissing an exception persist acknowledgement of its failure revision. Neither changes the outcome, stage evidence, source retention or canonical data. Unrelated successful enrichment does not reopen an acknowledged conversion failure. New failed attempts or changed failure evidence require acknowledgement again. Bulk acknowledgement authorizes every subject before mutating any; inapplicable items are returned separately.

There is no new generic identity merger, arbitrary destination override, destructive relocation or replacement for existing group declarations. Ambiguous undeclared inputs and conflicting canonical identities still require the established declaration/correction workflow. General cross-domain metadata editors remain owned by their domains.

## Notifications and administration

The existing notification service handles preferences, pause, active users, channel delivery and persistence. `ingestion.report` is a normal optional notification type. A bounded worker reconciliation pass uses current report evidence and existing notification deduplication keys. It can replay after restart. Concurrent insertions use the existing unique recipient/key index safely.

There is at most one settled summary and one grouped intervention notification per batch. Intervention can arrive before settlement for failed prerequisites/systemic stage errors, or after a previously successful/deferred summary if optional work subsequently fails. A summary already containing exceptions does not produce a redundant intervention. Retrying, worker recovery, read/dismiss state and deferred successes cannot create another settled summary. Reports and failure evidence outlive notification dismissal.

Stage 10 module defaults and Import policies use the existing inheritance, preview, validation and immutable intake snapshot contracts for reporting controls. Notification settings cannot disable publication integrity, indexing or reports. Configured recipient IDs cannot grant access to private reports: the current model authorizes only the initiating owner, so other configured recipients are suppressed. Delegated report sharing is not introduced by this milestone. Existing per-user notification and email preferences remain separate.

## Acceptance and remaining release work

Targeted integration evidence covers all eight outcomes, intentional skips, deferred settlement, partial fallback, ownership, bounded export, tie-safe cursors, stable acknowledgement, concurrent notification deduplication, deferred failure notification, policy/preference/revocation gates, real EPUB publication, duplicate reuse and private library activity. The existing conversion suite additionally checks reports on a real failing converter and required-validation review path.

Representative Edge checks use `tests/acceptance/ingestion-report-browser.test.ts` and `tests/ingestion-report-browser-smoke.mjs` against an isolated PostgreSQL fixture, with an isolated browser profile/CDP port. They exercise desktop dark at 1440×900 and mobile light at 390×844, 53-item pagination, JSON export, exception filtering/partial acknowledgement, Stage 10 save/readback and horizontal overflow. Screenshots remain local under `.acceptance/ing18`.

`tests/acceptance/ingestion-report-upgrade.ts` requires an empty test database, migrates through 0084, inserts prior-schema ingestion evidence, applies 0085 using the application's integrity-aware startup path and repeats startup. It asserts preservation of the existing state and the deferred outcome projection. Earlier applied production migrations are unchanged.

Remaining release acceptance includes full accessibility/keyboard/screen-reader review, all viewport/theme states, actual notification email-channel delivery, long-running large imports and query/resource measurements, uncommon filesystem conditions, and consolidated cross-module interruption/recovery acceptance. No full suite, throughput benchmark, Docker image build, release tag or publication is claimed. The existing hand-written migration/snapshot reconciliation limitation remains.

Interrupted archive reclamation belongs to TASK-09 storage maintenance: retain uncertain artifacts until identity-safe reclamation and interruption acceptance are implemented. Alias-only renormalization belongs to TASK-10 metadata maintenance. Neither is implemented here. General schedule administration, comprehensive maintenance, log retention and an operational dashboard remain outside this wave.

## Observed validation commands and results

Integration commands ran in the existing `feylore:ing15-finish-validation` image with current source/tests/migrations mounted and disposable PostgreSQL 16 databases. No application image was built. Set `DATABASE_URL`, `TEST_DATABASE_URL` and `FEYLORE_EXECUTION_TEST_URL` to the same isolated test database when reproducing.

- `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/ingestion-reporting.test.ts tests/notifications.test.ts tests/ingestion-conversion.test.ts` passed **41/41**, with no skipped tests. This includes 21 notification cases, 11 conversion cases and nine reporting cases. The conversion cases include real subprocess validation, fallback publication, required-failure review and killed-owner recovery. An unchanged conversion cleanup fixture left a queued cleanup referring to removed temporary storage; its later retry logged a transient failure. It did not fail the tests or touch real media. The final reporting run used a fresh database to avoid those leftovers.
- `... tests/ingestion-reporting.test.ts` on the finalized source and fresh schema passed **9/9**, with no skips, including the final destination-discovery, stage-history and safe legacy-detail assertions.
- The earlier related state/policy run, `... tests/ingestion-reporting.test.ts tests/ingestion-state.test.ts tests/processing-policy-api.test.ts`, passed **21/21**: eight then-current reporting cases, four state cases and nine policy API cases. The ninth reporting case was added afterward and is covered by the final run above.
- `... tests/ingestion-groups.test.ts tests/ingestion-video.test.ts tests/ingestion-local-domains.test.ts -t 'publishes a declared|publishes ordered multipart|publishes embedded local podcast metadata|publishes a standalone PDF in TTRPG|publishes independently ready episodes'` passed **7/7 selected cases**. The filter intentionally did not run 54 unchanged cases. It covers Audiobooks/Music coordinated publication, Movies/TV multipart publication, incremental TV episodes, local Podcasts and TTRPG PDF publication. A database aggregate confirmed one private `library.published` event per published item in these fixtures: Audiobooks 4/4, Music 4/4, Movies 5/5, TV 8/8, Podcasts 1/1 and Book-backed TTRPG 1/1. This is representative coverage, not a full cross-module regression run.
- `node --import=tsx tests/acceptance/ingestion-report-upgrade.ts` passed populated 0084-to-0085 upgrade and repeated startup checks using the application's migration integrity validation. Fresh migrations also passed in the integration databases.
- `node tests/ingestion-report-browser-smoke.mjs`, with isolated fixture credentials and `FEYLORE_SMOKE_CDP_PORT=9338`, passed at **1440x900 dark** and **390x844 light**. The final run includes reason-group filtering, pagination, JSON export, partial acknowledgement and Stage 10 save/readback. Screenshots were inspected locally. The fixture's initial teardown redundantly closed its database pool; its cleanup now uses the application's close hook once. A fresh-database fixture startup/shutdown rerun passed **1/1**. Use a fresh database for each fixture run: reusing its prior account was rejected by existing report ownership references.
- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` and the corresponding `tsconfig.server.json` check passed. Scoped ESLint and Prettier checks passed on changed code, including the upgrade script. `node scripts/check-migrations.mjs` validated **86 journal entries**; `git diff --check` passed.
- `node node_modules/vite/bin/vite.js build` passed. Existing large-chunk warnings remain. This frontend compilation is not a distribution or container build.

Initial new-test runs exposed an enum/text cast in the new report projection and missing UUID/derived-artifact evidence in synthetic fixtures; those were corrected before the passing runs. Browser harness retries also corrected a stale preview target and a wait between report-filter reloads. No assertions were weakened or tests disabled. Full suites, performance benchmarks, distribution security scans, real email delivery and release publication were not run.
