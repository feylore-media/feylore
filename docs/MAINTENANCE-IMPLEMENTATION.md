# Shared maintenance implementation

Functional milestone, 2026-12-07. This extends the existing task registry, durable schedules, pg-boss runner, admission and execution history. Migration `0087_shared_maintenance.sql` preserves existing schedules and media. It creates no sample records and enables no database backups.

## Operations and schedules

| Task | Behavior |
| --- | --- |
| `maintenance.staging` | Hourly backstop for the existing watcher and fenced ingestion recovery/cleanup dispatch. Records unavailable roots separately from missing or changed registered staging files. |
| `maintenance.filesystem` | Weekly registered-file and bounded directory reconciliation. Missing media, changed identity/size and unregistered files are review findings; no ingestion or canonical deletion. |
| `maintenance.integrity` | Randomized stable per-run checksum sample, or explicitly requested `full:true` audit. Hash-disabled storage is skipped. Full audits require the separate comprehensive opt-in; the monthly schedule starts disabled. |
| `maintenance.artwork` | Reclaims aged generated artwork only with recorded ownership, file identity, checksum, no active producer and no database File references. Legacy/uncertain artifacts remain for review. |
| `maintenance.cleanup` | Identity-proven abandoned archive/conversion workspaces, backup retention and bounded execution retention. Active leases, canonical Files, publication/transfer intents and retained sources take precedence. |
| `maintenance.metadata` | Cache expiry, durable provider recovery state, authorized dataset policy checks, alias-only normalization and eligible activation work. Health inspection sends no remote probes. |
| `maintenance.aliases` | Existing genre/tag relationships through formatting and domain setters, with subject locks and override protection; preserves provenance and unrelated fields. |
| `maintenance.dataset-local` | Durable activation cursor processes eligible pending/failed/disabled subjects through local-only enrichment. No unconditional full refresh or remote fallback. |
| `maintenance.search` | Repairs missing/stale domain search documents and removes search-only orphan documents; also checks artwork. `full:true` explicitly rebuilds enabled domain indexes with progress and cancellation. |
| `maintenance.library` / `maintenance.duplicates` | Reports inconsistent membership, orphan Files/empty representations and probable canonical identity matches. Never merges duplicates or deletes ambiguous library entities. Library maintenance includes optional integrity sampling. |
| `maintenance.statistics` / `maintenance.users` | Paged existing statistics backfill, goals/achievement evaluation and enabled joined challenges using current user grants. Existing source/event identities prevent repeated grants or facts. Friday also runs existing club maintenance. |
| `maintenance.clubs` | Existing club schedule and selection transition services, plus owner-membership consistency review. No membership or ownership changes are guessed. |
| `maintenance.system` | Existing abandoned-execution reconciliation and stale worker diagnostics. |
| `maintenance.retention` | Existing bounded successful-attempt/schedule bookkeeping retention, preserving failures, unresolved maintenance and ingestion-referenced evidence; configured backup retention. |
| `maintenance.backup` / `maintenance.backup-verify` | Explicitly configured PostgreSQL database backup and independent archive verification; see [restore procedure](DATABASE-BACKUPS.md). |

The editable weekly preset retains Monday filesystem, Tuesday metadata/datasets, Wednesday search/artwork, Thursday library/integrity/orphans, Friday statistics/goals, Saturday backup verification, Sunday cleanup/history. Saturday is unavailable until backups and native tools are configured. Existing preset edits survive restart; applying a new version remains explicit.

Separate durable built-in schedules cover hourly staging/system checks and daily statistics. Existing cache maintenance, continuous watchers and adaptive enrichment retain their cadence. Daily backups and Saturday verification are installed only after explicit backup configuration; administrators can edit schedules. Changing unrelated maintenance settings preserves those edits. Comprehensive integrity remains opt-in.

## Safety and boundaries

Registered-file and directory processing uses bounded pages and persisted cursors. Directory traversal keeps private paths in internal tables; public reports contain opaque identifiers. An unreadable root is an outage, not evidence that all its files disappeared. External and read-only storage is never cleaned. Ordinary reconciliation never restarts the full ingestion pipeline.

Interrupted archive cleanup uses persisted ownership/identity, settled ingestion state, active run checks, an archive ownership advisory lock and canonical/publication/transfer references. An execution disappearing is insufficient evidence to delete. Confirmed abandoned temporary creations may be reclaimed; uncertain creation windows remain review findings. Original retention remains authoritative.

Metadata dataset configuration supports `manual`, `notify`, `automatic`, capturing the configuring authorized actor and rechecking authority before unattended updates. All actual checks/downloads use existing outbound request and provider budget/circuit infrastructure. Alias processing does not fetch or extract files. Explicit metadata refresh remains the existing authorized refresh/reprocessing API. End-of-import eligibility is marked once after publication settles, preserves provider backoff and the global next cycle, and never enqueues an immediate remote burst. The randomized 31-150 minute cycle contract is unchanged.

Search publication and metadata setters retain ordinary incremental indexing. Reconciliation compares source freshness with `search_documents.indexed_at`; upgraded documents start stale. Full rebuilds use existing domain index services. User state, ratings, private activity, downloads and representation identity remain separate from metadata and cleanup.

Storage conflicts use storage IDs or the wildcard only for work covering all roots. Index reconciliation shares the existing indexing conflict scope. Backups use the configured storage scope and database advisory locks; unrelated work can retain admission. No global maintenance mutex or second scheduler exists. Task inputs reject scope fields the owning operation cannot honor; artwork/cleanup run across their applicable roots. User-specific reconciliation does not sweep unrelated clubs.

Bundled conversion/alignment modules register their own versioned definitions. Definition snapshots record implementation identity/version; metadata dataset attempts include the actual provider implementation version. Existing live capability checks, task schemas, permissions and resource limits block unavailable implementations without removing published content or history. No external executable installation or dynamic loading is added.

## Reports, permissions and administration

Tasks & jobs contains maintenance policies, destinations, backup retention/limits, integrity flags and authorized notification recipients. Existing Schedules and Resources remain authoritative. Execution history exposes bounded durable maintenance reports and JSON exports (default 50/max 100 findings per page), grouped reasons and examined/updated/skipped/unresolved counts. Storage findings link to existing storage settings; existing retry/manual-run controls remain the execution actions. Unsupported automatic repair/restore is not offered.

Global reports, backup lists and policy reads require both `jobs.read` and `system.settings.write` because they can summarize private instance state. Writes additionally require `jobs.enqueue`; task execution rechecks current permission. Policies use optimistic revisions. Exports omit paths, URLs, credentials and raw errors. Notifications target only current authorized active recipients/initiators, are grouped by task/scope/condition generation, and persist separately from reports. Routine clean success does not notify. Root outages can notify early; unchanged conditions deduplicate, while recovery permits a new recurrence notification.

Application operational logs are structured stdout, owned and rotated by the deployment logging driver. The application does not delete host log files. Successful execution diagnostics use configured history retention; unresolved failures remain durable. Configure host log rotation and preserve incident evidence separately. General severity/time/component log search remains ADMIN-14.06.

## Validation and limits

Linux Docker amd64, PostgreSQL 16, isolated databases and temporary media are the primary acceptance environment. Targeted files: `maintenance.test.ts`, `maintenance-recovery.test.ts`, `maintenance-migration.test.ts`, `task-platform.test.ts`, `metadata-datasets.test.ts`, `metadata-enrichment.test.ts`, `job-execution.test.ts`, `stats-api.test.ts`; selected native archive interruption cases cover existing publication/cleanup invariants. Recovery tests terminate actual worker processes and prove resumed cursors and preserved uncertain creations. Backup acceptance restores real state into a disposable database.

Browser acceptance: `tests/maintenance-browser-smoke.mjs` with `tests/acceptance/task-platform-browser.test.ts`, at 1440x900 and 390x844. Policy save/reload, authorized report export and viewport fit are checked; representative screenshots are inspected. Frontend/server type checks, changed TypeScript lint and frontend build are required.

This milestone does not establish ARM64 runtime acceptance, physical/network filesystem behavior, host-power-loss durability, large-library performance, a full test-suite pass, image build validation or release readiness. Artwork without reliable ownership remains for review; uncertain archive artifacts are intentionally retained. Backup archive verification is separate from an operator restore rehearsal. Media/configuration/secrets remain external backup responsibilities.

## Recorded checks

Commands were run inside the existing Linux amd64 validation runtime, with source/test/migration mounts and a fresh uniquely named PostgreSQL 16 test database for each acceptance group. The local `.acceptance/maintenance/run.ps1 <test_database> <test files...>` harness invokes `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts`; it supplies PostgreSQL 16 Bookworm tools from an isolated read-only volume. No image was built.

| Targeted run | Result |
| --- | --- |
| `maintenance.test.ts task-platform.test.ts maintenance-migration.test.ts` | 28 passed, no skips: storage/artwork/archive safety, cross-domain search, policy revisions, datasets, private idempotent users/clubs, backup native restore/recovery/retention, notifications, conflicts and upgrade/repeat startup. |
| Final `maintenance.test.ts` after strict operation scopes | 18 passed, no skips. Conflict fixture configures its own backup policy. |
| `task-platform.test.ts -t 'runs manual and event tasks'` | 1 passed, 8 explicitly deselected; confirms implementation identity/version in history. |
| `metadata-datasets.test.ts metadata-enrichment.test.ts job-execution.test.ts maintenance-recovery.test.ts` | 38 passed, no skips; actual worker termination, jitter, reservations and dataset recovery. |
| `stats-api.test.ts` | 8 passed; existing statistics/API regression. |
| `startup-migrations.test.ts` | 4 passed; fresh/concurrent/repeat startup, migration locks and integrity checks. |
| `ingestion-native-archives.test.ts -t 'recovers partial .* decoder output|recovers interrupted .* child publication'` | 4 passed, 38 explicitly deselected by the name filter; configured actual bundled 7-Zip reader. This is not a 42-case pass. |
| `node tests/maintenance-browser-smoke.mjs` | Passed 1440x900 and 390x844 policy save/reload, report/export and viewport checks. Representative screenshots inspected. |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` and `-p tsconfig.server.json --noEmit` | Passed. |
| Changed TypeScript/TSX/MJS `eslint`, Prettier checks and `node scripts/check-migrations.mjs` | Passed; 88 migration journal entries validated. |
| `node node_modules/vite/bin/vite.js build` | Passed; existing large-chunk advisory remains. |

Intermediate failures exposed and corrected completed archive-consumer guards, a dataset descriptor/qualified-ID mismatch and a source-loader cache artifact interfering with conservative backup recovery. Fixture corrections included explicit configuration isolation, UUID/text SQL casts, generated search ID, schema-parsed policy defaults and the established 422 validation status. One reused stale test database was rejected as acceptance evidence and replaced with uniquely named fresh fixtures. No failing assertion was skipped or excluded to obtain the final targeted result.
