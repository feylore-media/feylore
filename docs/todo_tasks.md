# Feylore — Tasks & Jobs implementation backlog

Companion: `todo_ingestion.md`. Shared pg-boss-backed task platform for all modules. Proposed default cadence: Monday storage reconciliation; Tuesday metadata/cache and dataset checks; Wednesday search/artwork; Thursday integrity/orphans; Friday statistics/goals; Saturday backup verification; Sunday cleanup/retention. Daily configured backups, hourly staging reconciliation, continuous watchers, and adaptive enrichment are separate from weekly jobs. Exact times and operational defaults require validation.

## Working rules

- All unchecked items require implementation or evidence of existing compliance; do not rebuild working services.
- Audit first, record code paths and tests, then close requirements individually. IDs are stable; cross-reference rather than duplicate work.
- V1 unless explicitly deferred. No destructive migration or source-file mutation without policy and verification.

## TASK-00 — Audit and ownership

Reconciled against `640fdb9`: [foundation evidence](INGESTION-CROSS-MODULE.md#foundation-reconciliation-and-storage-independence) maps producers, handlers, registry, admission, ownership and tests. Audit completion does not complete the unchecked scheduler, plugin and configuration requirements below.

- [x] **TASK-00.01** Inventory pg-boss setup, existing jobs, schedules and logging
- [x] **TASK-00.02** Map job producers and workers across modules
- [x] **TASK-00.03** Identify duplicate scheduling mechanisms
- [x] **TASK-00.04** Verify deployment and migration behavior
- [x] **TASK-00.05** Record existing capabilities and missing tests
- [x] **TASK-00.06** Reconcile V1 and deferred task scope

**Acceptance:** Existing working infrastructure is reused; ownership is documented.

## Shared functional milestone - 2026-12-07

[Implementation and evidence](TASK-SCHEDULING-IMPLEMENTATION.md) supersede earlier open scheduler/configuration statements below. Checked items cover the implemented shared platform. TASK-03.05/09 remain partial for every processor/mount and long-I/O boundary; [Administration Wave C](ADMINISTRATION-WAVE-C.md) supplies measured observations, bounded page rendering, a logger audit and bounded operational event retention/exports. Exact physical host/directory telemetry and large-library performance remain acceptance limits, not invented metrics. The subsequent [maintenance milestone](MAINTENANCE-IMPLEMENTATION.md) completes scoped storage/index/backup conflicts, useful weekly categories, conservative archive reclamation, alias renormalization, dataset activation and eligible end-of-import retries. Backup verification remains unavailable until explicitly configured.

## TASK-01 — Task registry

Wave 1A/1B adds a versioned registry, validated inputs, declared queue, permission, cancellation, resource limits and retry count. Built-in handlers register against it. Remaining work includes plugin lifecycle integration, scheduling declarations and richer task contracts. See [execution](../src/server/modules/jobs/execution.ts) and [registry](../src/server/modules/jobs/registry.ts).

- [x] **TASK-01.01** Define versioned task definition contract
- [x] **TASK-01.02** Allow modules and processors to register tasks independently
- [x] **TASK-01.03** Declare input schema, permissions, resource class and retry policy
- [x] **TASK-01.04** Declare scheduling eligibility and concurrency scope
- [x] **TASK-01.05** Support manual, event-driven, cron and adaptive execution
- [x] **TASK-01.06** Validate task configuration and unknown versions
- [x] **TASK-01.07** Register built-in tasks through shared contract

**Acceptance:** New module task can register without editing central scheduler logic.

## TASK-02 — Durable task and job model

Migration 0057 extends job runs with operation and correlation IDs, dispatch state, execution leases and attempt history. Dispatch inserts the pg-boss delivery and updates its application record in one transaction. Workers reconcile missing deliveries and expired leases. PostgreSQL fences application database writes from stale executions. All adopted ingestion modules now resume valid stage checkpoints, reconcile owned transfer artifacts and commit publication with an independent cleanup dispatch intent.

Automatic ingestion grouping persists inference plans before member attachment and reuses these same jobs, leases and coordinated/incremental publication. Actual worker termination covers interrupted inferred intake and grouped publication; see [grouping evidence](INGESTION-CROSS-MODULE.md#automatic-grouping). This does not close general task hierarchy, configuration UI or long-I/O admission/heartbeat requirements.

- [x] **TASK-02.01** Distinguish user-facing task, executable job and worker
- [x] **TASK-02.02** Link parent tasks, batches and child jobs
- [x] **TASK-02.03** Persist lifecycle, progress, timestamps and outcome
- [x] **TASK-02.04** Use pg-boss for execution, application records for durable history
- [x] **TASK-02.05** Record correlation IDs and configuration snapshots
- [x] **TASK-02.06** Define idempotency and execution leases
- [x] **TASK-02.07** Index active and historical queries
- [x] **TASK-02.08** Migrate without losing existing task history

**Acceptance:** Queue cleanup does not erase user-visible task history.

## TASK-03 — Resource and priority controls

Admission is instance-wide with a configurable global limit and per-class limits, with conservative defaults of four global jobs and one publication conversion slot. Interactive work receives a 30-second ordering advantage, after which older bulk work takes precedence. Resource settings are validated and read during admission. Conversion temporary reservations use a configurable ceiling and minimum free space; broader per-processor and disk admission remain open.

- [x] **TASK-03.01** Support interactive, normal, bulk and maintenance priorities
- [x] **TASK-03.02** Prevent starvation with fair scheduling
- [x] **TASK-03.03** Set global and resource-class concurrency
- [x] **TASK-03.04** Allow per-processor heavy job limits

Storyteller CTC adds the independent `publication-alignment` class with default concurrency one, shared durable execution ownership and bounded child processes. The Linux remote and precomputed job paths passed real-worker cancellation, killed-owner recovery, stale fencing, verified evidence reuse, duplicate prevention and abandoned-workspace cleanup. A held alignment blocks another alignment while light ingestion publishes. Broader per-implementation limits and disk admission across every processor remain open.
- [ ] **TASK-03.05** Enforce temporary disk and free-space thresholds
- [x] **TASK-03.06** Coordinate API budgets with ingestion provider controls
- [x] **TASK-03.07** Support global ingestion pause independent of backups
- [x] **TASK-03.08** Expose low-resource, balanced and performance presets

**Administration resource evidence (2026-12-05):** `administration.resources.v1` is the authoritative resource document for global/class task admission and conversion staging ceilings. Six versioned, editable presets (low resource, balanced, high performance, large library migration, external library, offline operation) have a server-generated before/after preview and stale-state token before apply; only explicit resource and metadata acquisition values change. `tests/processing-policy-api.test.ts` covers invalid limits, preview/apply and stale tokens. Provider API capacity is configured through the existing metadata infrastructure settings. Configured per-implementation admission is enforced by the shared dispatcher. Wave C adds live administrator disk/free-space enforcement at ordinary archive reservation boundaries; every-processor/mount and long-I/O acceptance remain open.
- [ ] **TASK-03.09** Apply live safety limits to running workloads at safe boundaries

**Acceptance:** Heavy conversion cannot monopolize all workers or exceed configured limits.

**Conversion foundation evidence (2026-12-05):** `ingest.convert` has an independent instance-wide `publication-conversion` resource limit, shared execution fencing/cancellation and bounded subprocess heap/time/workspace usage. The real-worker interruption test in `tests/ingestion-conversion.test.ts` holds one heavy operation, proves a second heavy operation waits while light ingestion publishes, kills the owner and recovers its verified artifact without duplication. Passed on Windows x64 and Linux Docker amd64. Shared execution regression: 8/8 after explicit database migration. Configured processor-specific admission is implemented by the shared dispatcher; broader per-implementation acceptance remains open. Shared conversion/archive temporary reservations and statfs admission add TASK-03.05 evidence without certifying every processor or mount. See [implementation and measured runtime cost](PUBLICATION-CONVERSION.md).

**Storage retention milestone (2026-12-06):** Original period retention queues the existing fenced `ingest.cleanup` task with a persisted deadline and `eligible_at`. Reprocessing uses existing library admission, conversion admission and alignment admission. Archive execution has bounded bytes/time/cancellation. This adds no general scheduler or operational reporting surface. Broader processor disk admission, archive termination/reclamation and uncommon filesystem acceptance remain open; see [storage policy evidence](INGESTION-STORAGE-POLICIES.md).

## TASK-04 — Cron and adaptive scheduling

- [x] **TASK-04.01** Persist schedules and instance timezone
- [x] **TASK-04.02** Support daily, weekly and raw cron editor
- [x] **TASK-04.03** Validate cron expressions and preview next executions
- [x] **TASK-04.04** Define DST and timezone-change behavior
- [x] **TASK-04.05** Prevent overlapping runs by default
- [x] **TASK-04.06** Support skip or run-once missed execution policy
- [x] **TASK-04.07** Avoid replay storms after downtime
- [x] **TASK-04.08** Use durable scheduler ownership across replicas
- [x] **TASK-04.09** Support enable/disable and run now
- [x] **TASK-04.10** Keep deferred enrichment fixed random 31–150 minutes per ING-13
- [x] **TASK-04.11** Honor task dependencies and resource availability

**Acceptance:** Restart and multiple schedulers do not duplicate scheduled executions.

## TASK-05 — Lifecycle and recovery

Cancellation requests persist and running handlers receive a cooperative signal. Successful attempt history has a configurable retention period, defaulting to 30 days. Failed attempts remain available through the authorized attempts endpoint. Ingestion supplies operation-specific durable artifact/transfer/publication and independent cleanup protocols. Other side-effectful handlers still need their own recovery acceptance; shared leases alone do not make arbitrary filesystem effects transactional.

- [x] **TASK-05.01** Support start, pause, resume, graceful stop and cancel where applicable
- [x] **TASK-05.02** Distinguish stopping new work from interrupting active work
- [x] **TASK-05.03** Support retry failed units and restart from safe checkpoint
- [x] **TASK-05.04** Preserve completed work
- [x] **TASK-05.05** Recover expired leases and reconcile artifacts
- [x] **TASK-05.06** Bound retries with backoff and classify permanent errors
- [x] **TASK-05.07** Expose unsupported cancellation clearly
      Active queued-only handlers return an explicit reason; cooperative cancellation remains a request acknowledged at safe boundaries.
- [x] **TASK-05.08** Restrict force interruption to safe recovery path
- [x] **TASK-05.09** Handle worker shutdown and deployment restarts
- [x] **TASK-05.10** Avoid Docker socket or arbitrary command execution

**Acceptance:** Worker termination and cancellation leave consistent durable state.

## TASK-06 — Administration and monitoring

**Wave C evidence:** [Observation windows/units, bounded samples, queue/worker/admission state, history/actions, logging audit and retention](ADMINISTRATION-WAVE-C.md). Measurements remain distinct from unavailable physical host/directory telemetry. Current pages use bounded server pagination; 200k-item responsiveness and exhaustive processor/filesystem acceptance are not closed.

- [x] **TASK-06.01** Build active tasks, schedules, queues, workers and history pages
- [x] **TASK-06.02** Show next run, last success, duration and outcome
- [x] **TASK-06.03** Show progress, throughput, queue depth and oldest job age
- [x] **TASK-06.04** Provide task-specific controls and logs
- [x] **TASK-06.05** Support filters, pagination and virtualized large lists
- [x] **TASK-06.06** Show blocked reason and resource contention
- [x] **TASK-06.07** Provide weekly calendar view
- [x] **TASK-06.08** Enforce authorization and audit control actions

**Acceptance:** Administrator can identify and safely control a stalled bulk import.

## TASK-07 — Structured logging and diagnostics

- [x] **TASK-07.01** Audit existing logger and adopt structured logging consistently
- [x] **TASK-07.02** Separate operational logs, durable task history and security audit
- [x] **TASK-07.03** Correlate batch, item, stage, task, job and worker IDs
- [x] **TASK-07.04** Capture processor/provider errors and durations
- [x] **TASK-07.05** Redact credentials, tokens and sensitive paths where appropriate
- [x] **TASK-07.06** Support configurable retention and bounded log storage
- [x] **TASK-07.07** Preserve unresolved failure diagnostics
- [x] **TASK-07.08** Expose redacted diagnostic export
- [x] **TASK-07.09** Track worker health, retry rates, provider failures and temporary storage
- [x] **TASK-07.10** Avoid unbounded per-file success logging

**Ingestion evidence (2026-12-06):** [ING-18 reporting](INGESTION-REPORTING.md) uses existing batch/item/job/execution correlation IDs, stage reasons and durations, bounded redacted exports and preserved failure history. It avoids per-file success logs and does not introduce another logging platform. This supplies the ingestion portion of TASK-07.02-05/07-08/10; the unchecked general diagnostics/retention/health work remains open.

**Acceptance:** A failed stage is traceable across worker and task history without leaking secrets.

## TASK-08 — Maintenance presets and calendar

- [x] **TASK-08.01** Create versioned weekly maintenance presets
- [x] **TASK-08.02** Distribute expensive jobs across days rather than one nightly burst
- [x] **TASK-08.03** Allow administrator changes to ordinary schedules
- [x] **TASK-08.04** Use instance timezone and configurable maintenance windows
- [x] **TASK-08.05** Separate continuous/event-driven work from cron reconciliation
- [x] **TASK-08.06** Keep disabled modules from scheduling irrelevant tasks
- [x] **TASK-08.07** Expose effective schedule preview
- [x] **TASK-08.08** Avoid overlap between conflicting storage, indexing and backup jobs

**Acceptance:** Default calendar spreads load; small hosts can run maintenance without blocking normal use.

## TASK-09 — Storage maintenance

The registered `ingest.cleanup` handler and startup dispatch reconciliation use shared leases/fencing and publication/artifact ownership checks. External watcher maintenance pages registered Files, records missing status and reports changed observations without deleting canonical data. Scans honor external hash settings and preserve published source evidence; see [storage acceptance](INGESTION-CROSS-MODULE.md#foundation-reconciliation-and-storage-independence). Shared maintenance now provides schedules, conservative orphan/derivative review/cleanup, integrity sampling/opt-in audit and durable reports; see [implementation and evidence](MAINTENANCE-IMPLEMENTATION.md).

Final foundation acceptance passed 144 PostgreSQL/real-worker cases across nine files, including eight shared-execution cases and 35 storage-independence cases. Fresh and populated migration/repeat-startup checks passed. Long-I/O ownership/heartbeat/cancellation acceptance remains a specific TASK-02/05 gap; the short deterministic fixtures do not close it. See [recorded evidence and commands](INGESTION-CROSS-MODULE.md#foundation-acceptance-2026-12-04).

- [x] **TASK-09.01** Register hourly staging reconciliation alongside watchers
- [x] **TASK-09.02** Register weekly media filesystem reconciliation
- [x] **TASK-09.03** Detect missing and orphaned files without destructive default actions
- [x] **TASK-09.04** Register temporary artifact cleanup with lease checks
- [x] **TASK-09.05** Register artwork and derivative cleanup
      Known abandoned creations are reclaimed using persisted identity and execution/reference guards. Actual worker termination tests preserve uncertain creations for review; originals and published representations remain protected.
- [x] **TASK-09.06** Register optional integrity sampling and monthly comprehensive audit
- [x] **TASK-09.07** Respect read-only, external and hash-disabled mount policies
- [x] **TASK-09.08** Report missing media and cleanup results

**Acceptance:** Maintenance never deletes active artifacts or external media unexpectedly.

**Maintenance evidence (2026-12-07):** [Operation ownership, safety, schedules, authorization, validation and limits](MAINTENANCE-IMPLEMENTATION.md). The listed checks cover the applicable implemented capabilities; broader performance/release gates remain open.

## TASK-10 — Metadata and datasets

- [x] **TASK-10.01** Register cache expiry and size maintenance
- [x] **TASK-10.02** Register provider health and deferred retry operations
- [x] **TASK-10.03** Register dataset update checks and optional download/index jobs
- [x] **TASK-10.04** Register alias renormalization and explicit metadata refresh
      Bounded alias-only maintenance reuses canonical vocabulary relationships, domain setters and indexes while retaining overrides/provenance. Explicit remote refresh remains the existing authorized API.
- [x] **TASK-10.05** Register deferred enrichment task with fixed jitter
- [x] **TASK-10.06** Reuse provider budgets across scheduled and manual tasks
- [x] **TASK-10.07** Aggregate provider and dataset failures

**Current evidence:** `metadata.cache.cleanup` is registered in the shared task registry and enqueued at worker startup/hourly with singleton bulk execution. PostgreSQL tests verify bounded expiry/quota cleanup without deleting live claims. Shared provider admissions also govern manual refresh, connection tests and ordinary metadata jobs. TASK-10.05/06 now use registered deferred/application jobs and the same provider admission controls as interactive refresh. Fixed 31-150 minute cycle jitter, durable restart recovery, bounded module fairness and interactive reservations are documented/tested in [enrichment evidence](METADATA-ENRICHMENT.md). `maintenance.metadata` inspects existing recovery/circuit state without remote health probes, performs authorized dataset checks and persists grouped provider/dataset failures. End-of-import retries preserve cycle cadence and backoff. See [provider infrastructure evidence](METADATA-PROVIDERS.md#shared-infrastructure-validation).

**Dataset evidence (2026-12-05):** `metadata.dataset.check`, `metadata.dataset.import` and `metadata.dataset.remove` use registered shared task contracts and live administration authorization. Actual pg-boss process termination/restart resumes a durable dataset checkpoint. Existing hourly cache maintenance also reconciles terminal dataset tasks and removes owned stale attempts in bounded passes. The subsequent shared maintenance milestone adds manual/notify/automatic dataset policies and bounded eligible local-only activation work, without unconditional library refresh. See [dataset setup and validation](METADATA-DATASETS.md).

**Validation:** [Dataset evidence](METADATA-DATASETS.md#validation-evidence--2026-12-05) includes real pg-boss import, checkpoint recovery after process termination, shared provider budgets, cancellation reconciliation and a passing embedded-ingestion/bulk-refresh regression pair. Fixture-owned queued jobs are cancelled at teardown to prevent cross-file worker contamination.

**Acceptance:** Scheduled metadata work cannot bypass ingestion API protections.

**Maintenance evidence (2026-12-07):** [Operation ownership, safety, schedules, authorization, validation and limits](MAINTENANCE-IMPLEMENTATION.md). The listed checks cover the applicable implemented capabilities; broader performance/release gates remain open.

## TASK-11 — Search and library maintenance

- [x] **TASK-11.01** Register incremental indexing event consumers
- [x] **TASK-11.02** Register weekly search reconciliation
- [x] **TASK-11.03** Support explicit full rebuild with progress and resource controls
- [x] **TASK-11.04** Detect orphaned records and inconsistent relationships
- [x] **TASK-11.05** Register duplicate review tasks without automatic destructive merges
- [x] **TASK-11.06** Register library statistics reconciliation

**Acceptance:** Search repairs are idempotent and do not require full rebuild for ordinary changes.

**Maintenance evidence (2026-12-07):** [Operation ownership, safety, schedules, authorization, validation and limits](MAINTENANCE-IMPLEMENTATION.md). The listed checks cover the applicable implemented capabilities; broader performance/release gates remain open.

## TASK-12 — User and club maintenance

- [x] **TASK-12.01** Register daily reading/listening statistics reconciliation
- [x] **TASK-12.02** Register goals and achievement reconciliation
- [x] **TASK-12.03** Keep normal progress updates event-driven
- [x] **TASK-12.04** Register club goal and membership consistency tasks where supported
- [x] **TASK-12.05** Respect user privacy and club permissions
- [x] **TASK-12.06** Defer release calendar and federation-specific jobs until corresponding features exist

**Acceptance:** Scheduled reconciliation repairs drift without delaying ordinary user updates.

**Maintenance evidence (2026-12-07):** [Operation ownership, safety, schedules, authorization, validation and limits](MAINTENANCE-IMPLEMENTATION.md). The listed checks cover the applicable implemented capabilities; broader performance/release gates remain open.

## TASK-13 — System maintenance and backups

- [x] **TASK-13.01** Register abandoned job recovery and worker health monitoring
- [x] **TASK-13.02** Register database backup only when configured
- [x] **TASK-13.03** Support daily backup schedule and periodic verification
- [x] **TASK-13.04** Validate backup destination, retention and free space
- [x] **TASK-13.05** Document restore procedure and test restoration
- [x] **TASK-13.06** Register job history and log retention
- [x] **TASK-13.07** Register safe temporary cleanup
- [x] **TASK-13.08** Coordinate backup and migration locks
- [x] **TASK-13.09** Do not assume backup success without verification

**Acceptance:** A verified backup can be restored; maintenance cannot erase unresolved diagnostics.

**Maintenance evidence (2026-12-07):** [Operation ownership, safety, schedules, authorization, validation and limits](MAINTENANCE-IMPLEMENTATION.md). [Native packaging and disposable restore procedure](DATABASE-BACKUPS.md). Operational process logs remain stdout and use deployment logging-driver rotation; the application retains unresolved execution diagnostics and does not delete host logs.

## TASK-14 — Plugin task registration

- [x] **TASK-14.01** Allow bundled processors to register task capabilities
- [x] **TASK-14.02** Validate task schema, permissions and resource requirements
- [x] **TASK-14.03** Record implementation version in execution history
- [x] **TASK-14.04** Disable unavailable implementations safely
- [x] **TASK-14.05** Prevent plugins from bypassing scheduler and resource controls
- [x] **TASK-14.06** Prepare contract for V2 external executable plugins without loading arbitrary code

**Acceptance:** Storyteller adapter can register work through the same task infrastructure.

**Maintenance evidence (2026-12-07):** [Operation ownership, safety, schedules, authorization, validation and limits](MAINTENANCE-IMPLEMENTATION.md). Versioned bundled registration and live capability gates are implemented; external executable installation remains V2 and is not loaded.

## TASK-15 — Reporting and notifications

- [x] **TASK-15.01** Persist task outcome and detailed report independently of notification
- [x] **TASK-15.02** Notify initiator and configured recipients
- [x] **TASK-15.03** Group exceptions and suppress routine per-item success notifications
- [x] **TASK-15.04** Notify systemic failures early
- [x] **TASK-15.05** Aggregate recurring maintenance failures
- [x] **TASK-15.06** Expose retry and report export actions
- [x] **TASK-15.07** Prevent notification storms with deduplication
- [x] **TASK-15.08** Link ingestion reports to ING-18

**Ingestion evidence (2026-12-06):** [ING-18](INGESTION-REPORTING.md) implements the ingestion portions of TASK-15.01-04/06-07: persistent owned reports, eligible recipients, grouped early and settled notifications, bounded existing actions/export and concurrent deduplication. Optional deferred successes do not notify per subject. Acknowledgement and notification dismissal preserve failure outcomes. The subsequent shared maintenance milestone extends these requirements to non-ingestion tasks with authorized reports, grouped recurring-condition generations and bounded exports.

**Acceptance:** Dismissed notifications do not remove task history or actionable failures.

**Maintenance evidence (2026-12-07):** [Operation ownership, safety, schedules, authorization, validation and limits](MAINTENANCE-IMPLEMENTATION.md). The listed checks cover the applicable implemented capabilities; broader performance/release gates remain open.

## TASK-16 — Performance and recovery tests

- [ ] **TASK-16.01** Test concurrent tasks and worker replicas
- [ ] **TASK-16.02** Test schedule overlap and missed runs
- [ ] **TASK-16.03** Test timezone and DST transitions
- [ ] **TASK-16.04** Test pause, resume, cancellation and retry
- [ ] **TASK-16.05** Test worker crash and stale lease recovery
- [ ] **TASK-16.06** Test database restart and deployment interruption
- [ ] **TASK-16.07** Test resource contention with ingestion and maintenance
- [ ] **TASK-16.08** Test 100k+ queued work units without unbounded memory
- [x] **TASK-16.09** Test logging retention and redaction — [Wave C evidence](ADMINISTRATION-WAVE-C.md) covers expiry/count bounds, safe exports and unresolved diagnostic preservation; external deployment stdout acceptance remains separate.
- [x] **TASK-16.10** Test backup restore and failed backup reporting — supported Linux PostgreSQL 16 deployment; native Windows limitation remains separate below.
- [ ] **TASK-16.11** Measure queue latency, throughput and UI responsiveness
- [ ] **TASK-16.12** Use synthetic jobs and mocked providers for stress tests

**Acceptance:** No duplicate side effects or replay storms; measured resource bounds and recovery evidence.

## TASK-17 — Release and setup foundations

- [ ] **TASK-17.01** Document task registry and scheduling contracts
- [ ] **TASK-17.02** Provide configuration validation and import/export APIs
- [ ] **TASK-17.03** Expose reusable maintenance and host presets for future setup wizard
- [ ] **TASK-17.04** Document default schedules and operational controls
- [ ] **TASK-17.05** Cross-reference ingestion dependencies and master release checklist
- [ ] **TASK-17.06** Defer wizard UI and external executable task installation

**Acceptance:** V1 task platform supports ingestion and existing module maintenance without external cron scripts.

## Completion

- [ ] Record implementation evidence, migration results and test artifacts for every requirement.
- [ ] Link this backlog from `todo.md` and reconcile `V1-SCOPE.md`; move deferred items to `todo_v2.md`.
- [ ] Document unresolved release blockers explicitly.

## Consolidated functional disposition — 2026-12-09

The Linux isolated acceptance run passed all 72 intake/maintenance tests, including actual backup creation, independent archive verification, restore into another disposable database, marker preservation, retention safety, scope conflicts and cancellation. PostgreSQL tools came from the same `postgres:16-bookworm` source and libpq runtime used by the deployment Dockerfile; no application image was built. Native Windows still intentionally returns `postgres_backup_requires_linux`; the initial native run reproduced one backup-policy 422 and two execution failures. This is platform compatibility, not a replacement backup-engine requirement. No platform skip or weakened restore assertion was added.

TASK-16.01–05/07 have representative existing shared-task, scheduling, DST, lease/fencing, pause/resume/cancel and resource-contention fixtures; unchecked broader matrices are acceptance rather than absent execution services. TASK-16.06 retains deployment/database restart acceptance. TASK-16.08/11/12 retain scale/low-resource acceptance. TASK-03.05/09 retain broader per-processor/mount declarations and long-I/O safety coverage; archive/conversion/alignment bounds and ordinary admission already operate. TASK-17.01–05 have registry/configuration/preset/documentation infrastructure from shared maintenance and Waves A–D; exhaustive release/setup consumption remains acceptance. TASK-17.06's wizard UI/executable installation deferral remains explicit.

Dataset activation, alias maintenance and one eligible end-of-import retry pass already use registered tasks. A fixture now waits for the durable activation checkpoint after canonical publication, avoiding a timing-dependent assertion. Cleanup's canonical identity lock no longer blocks ordinary metadata updates while holding an intake-item lock. Existing worker lifecycle and source-preservation assertions remain intact. See [implementation/results](INGESTION-CROSS-MODULE.md#consolidated-functional-closure--2026-12-09) and the [owning ingestion classification](todo_ingestion.md#consolidated-functional-disposition--2026-12-09). No additional scheduler, maintenance category or worker framework was added.

### Administration Wave B ? metadata task integration (2026-12-07)

Metadata General exposes the existing fixed randomized 31?150-minute scheduler, enable/pause controls, persisted next run, paged pending/unresolved subjects and authorized retries. Formatting invokes maintenance.aliases with its supported entityType scope; Cache links metadata.cache.cleanup and maintenance.metadata. Dataset check/import/retry/remove use metadata.dataset.* tasks, and cancellation uses the existing execution controller. Dataset activation continues to enqueue maintenance.dataset-local. No metadata-specific scheduler or task controller was added. Execution reports and maintenance schedules remain the authoritative operational surfaces. [Implementation and validation limits](ADMINISTRATION.md#wave-b-functional-implementation). TASK-04.10 stays closed; broader TASK acceptance is unchanged.

### Unresolved validation follow-up: native Windows PostgreSQL backups (2026-12-08)

- [ ] Reconcile native-Windows expectations in the three backup-related cases of `tests/maintenance.test.ts`: policy save expects 200 but receives 422, and backup/coordination operations return `postgres_backup_requires_linux`. These remain unresolved. The fresh Wave B maintenance run had 15 passed and 3 failed; metadata alias/update-policy/local-dataset activation cases passed. `postgres-tools.ts` intentionally rejects non-Linux backup execution before any metadata work. The milestone review confirmed that this platform guard, maintenance registry, backup-policy route and maintenance tests are unchanged from `cd903ac`; the failures are unrelated to Wave B. Keep Linux backup acceptance and any fixture portability correction in maintenance work; no platform skips or weakened assertions were introduced. [Recorded evidence](ADMINISTRATION.md#wave-b-validation--2026-12-07).


## Wave D reconciliation — 2026-12-08

[Wave D](ADMINISTRATION-WAVE-D.md) adds the registered informational application update check, one optional shared cron/interval schedule and existing notification delivery/deduplication. Current schedule edits are reflected by Update and protected by revision/token checks. Audit records remain independent of operational log/task history retention. See the [consolidated functional handoff](ADMINISTRATION-WAVE-D.md#remaining-functional-handoff). TASK-03.05/09 broader processor/mount enforcement and long-I/O ownership/cancellation remain partial; TASK-16 scale/platform/release acceptance remains open. Native Windows backup failures, optional processor distribution licensing and Docker application image/full-suite validation are not resolved by this wave.
