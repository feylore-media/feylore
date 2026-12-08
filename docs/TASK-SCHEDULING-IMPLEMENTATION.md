# Shared tasks and scheduling - functional milestone

Implemented 2026-12-07, following `5c06dd3`. The existing registry, PostgreSQL admission lock, application job records, fenced execution attempts and pg-boss deliveries remain the execution authority. This milestone does not implement the remaining maintenance catalog.

## Definitions, executions and ownership

`jobs/registry.ts` declares version 1 task identity, owner, optional bundled capability/module dependencies, validated input/configuration, triggers, permission, resource class, overlap scope, cancellation and bounded attempts. Bundled registrations use the same contract; external executable plugins are outside this milestone. Unknown versions and duplicate registrations fail validation. Live module, capability and actor permission checks run at enqueue, scheduled reconciliation and claim. An unavailable task remains visible with a reason.

Migration 0086 adds immutable execution configuration/definition snapshots, initiating actor, trigger, processor and parent references without rewriting previous history. `job_runs` owns execution state; pg-boss jobs deliver it; `job_execution_attempts` records each leased attempt. Parent fan-out is bounded to 128 direct children and eight levels, with database locking enforcing the insert boundary. Parent controls apply to descendant admission. Parent completion describes its own unit; ingestion batch/report services remain authoritative for publication settlement and aggregate outcomes. Existing correlation identifiers link those reports.

## Scheduling and time

`task_schedules` stores versioned cron or elapsed-minute intervals, explicit IANA timezone, enablement, configuration, revision, next/last run and result. The existing runner reconciles at most 32 due schedules under its admission transaction lock. A unique occurrence record and shared singleton prevent duplicate scheduled/manual work. Configuration edits use optimistic revisions and recompute the next future occurrence; they do not replay old timing. Global pause keeps due schedules pending until resumed.

Cron has five fields, with daily/weekly shortcuts and five-date preview. Missing spring DST wall-clock times are skipped; repeated autumn wall-clock times run once. Intervals measure UTC elapsed time. Instance timezone initializes new schedules; changing it leaves existing explicit schedule zones intact. `skip` drops occurrences more than one minute late; `run_once` coalesces downtime to one occurrence. Both advance from current time, preventing replay storms. Overlap is skipped rather than queued repeatedly. Dependency checks concern registered availability, not arbitrary execution DAGs.

The existing adaptive enrichment service retains its inclusive randomized 31-150 minute cadence, controls and durable next-run state. It is labeled adaptive and has no generic interval editor. The former hourly metadata cache timer now uses one persisted shared interval schedule; ordinary ingestion and domain events still enqueue existing handlers.

## Controls and resources

Global task pause blocks new dispatch/claims and is separate from ingestion pause. Execution pause/resume gates the execution and its descendants. Stop cancels queued remainder and lets active work drain. Cancel signals cooperative handlers; active queued-only handlers return `queued_cancellation_only`. There is no force-kill or container API. Generic retry preserves configuration/correlation and uses current authorization; ingestion and enrichment retries continue through their domain APIs. Lease recovery and stale-write fencing remain unchanged.

Resource policy reuses global/class admission and presets, adds task/capability processor limits (zero disables optional work), and supports interactive, normal, bulk and maintenance aging priorities. Reserved work may drain after a limit changes; limits do not forcibly interrupt active processors. Conversion/alignment admission checks tracked temporary artifact bytes and free space on the worker temporary volume; domain reservations and output-root checks still enforce actual writes. This is not a guarantee about every filesystem or archive workspace. Provider budgets, circuit/backoff controls and the reserved interactive provider lane remain owned by metadata infrastructure.

## Administration, diagnostics and retention

Operations has a registered task catalog, existing active task groups, schedules, execution history and task diagnostics. Resources exposes processor limits. Lists use server cursors with limits up to 100, bounded polling and filters; active grouping aggregates in PostgreSQL rather than loading every execution into application memory. History includes progress when reported, block reasons, duration, safe configuration, child counts and ingestion report links. Worker entries are heartbeat observations, not a distributed control plane.

Reads require `jobs.read`. Generic dispatch/configuration additionally requires `jobs.enqueue`, `system.settings.write` and task-specific permission; execution controls also require `jobs.cancel`. Domain endpoints retain their own authorization. Control/configuration operations are audited. Diagnostics expose structured attempt identifiers, reason codes and duration, with bounded private exports. They are separate from process stdout and security audit. Raw payloads, raw errors and paths are excluded; sensitive configuration keys are redacted and secret-bearing task configuration is rejected. Successful attempts/ordinary occurrences expire under configurable retention (30 days default), preserving ingestion-referenced evidence and unresolved failures. Durable run summaries remain; no arbitrary log-file viewer or comprehensive monitoring dashboard is provided. Routine successful jobs no longer emit per-job stdout events.

## Balanced weekly preset

A saved preset has schema version, editable revision and content version. Its seven-day preview retains Monday storage; Tuesday metadata/datasets; Wednesday search/artwork; Thursday integrity/orphans; Friday statistics; Saturday backup/verification; Sunday temporary/history cleanup. Only implemented unattended tasks are enabled: metadata cache cleanup, Books search indexing, and statistics backfill. Empty categories explicitly show no implemented unattended task. Ordinary retention and the hourly cache interval remain independent. Applying a previewed version changes only schedules owned by that preset; unrelated schedules/configuration survive. There is no successful placeholder maintenance job.

## Validation and practical limits

Targeted Linux tests used the existing validation image with mounted source and fresh isolated PostgreSQL databases; no application image was built. Commands: `vitest run --config vitest.integration.config.ts tests/task-platform.test.ts tests/admin-storage-jobs.test.ts tests/processing-policy-api.test.ts` (26/26); `tests/job-execution.test.ts` (8/8); `tests/metadata-enrichment.test.ts` (17/17). Unit scheduling/storage checks: `vitest run --config vitest.unit.config.ts tests/task-platform-scheduling.test.ts` (4/4). The populated 0085 to 0086 harness, `node --import=tsx tests/acceptance/task-platform-upgrade.ts`, passed and repeated startup preserved prior history. `tsc -p tsconfig.json --noEmit`, `tsc -p tsconfig.server.json --noEmit`, scoped ESLint and `node scripts/check-migrations.mjs` passed. `vite build` passed with the existing large-chunk warning.

Initial worker validation failed with incomplete test environment and cascading worker leftovers; a fresh run with the required test environment passed all eight cases without assertion changes. A four-case enrichment filter passed three and failed the budget case because its pending fixture is created by another excluded case; running the full targeted enrichment file passed all 17 without changing tests. These runs are not full-suite or release validation.

Desktop 1440x900 dark and mobile 390x844 light Edge checks use `tests/acceptance/task-platform-browser.test.ts` and `tests/task-platform-browser-smoke.mjs`: registered tasks, schedule creation/preview, weekly preset and repeat saves, history/diagnostics pagination and exports. Screenshots are local ignored evidence.

Remaining maintenance requirements stay open: interrupted archive reclamation, alias-only renormalization, dataset activation processing and deferred enrichment retry policies. Broader maintenance conflict coordination, every-processor disk/long-I/O safety, throughput/queue-age dashboards, arbitrary log search, exhaustive DST/filesystem acceptance and large-library optimization are not claimed complete.

## Shared maintenance adoption

[Shared maintenance](MAINTENANCE-IMPLEMENTATION.md) now supplies implemented weekly tasks, scoped storage/index/backup conflicts, durable reports and native backup controls. Earlier empty-category and future-maintenance statements in this document describe the scheduling-only milestone and are superseded for these operations. Existing saved preset versions remain unchanged until explicitly edited/applied.

## Administration Wave C

[Wave C](ADMINISTRATION-WAVE-C.md) supersedes earlier missing monitoring/log-search UI statements: current durable/queue state, measured bounded historical observations, worker health, separate operational event search/retention/export, schedule availability/outcome drilldown and bundled capability lifecycle use the same platform. Ordinary archive reservations now honor current administrator temporary/free-space limits. Durable attempt diagnostics remain independently accessible. Item recovery cannot race a still-live owner or duplicate a concurrent retry. Large-library, every-processor/mount, long-I/O, backup/platform and comprehensive release acceptance remain in their owning backlogs.
