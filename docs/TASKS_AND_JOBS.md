# Feylore — Tasks & Jobs

**Status:** Shared functional infrastructure implemented; remaining maintenance and broader operational requirements remain tracked below. See [implementation, scheduling semantics and validation](TASK-SCHEDULING-IMPLEMENTATION.md).

## 1. Purpose and ownership

Tasks & Jobs is the shared background execution platform for all Feylore modules. It coordinates imports lasting hours or days, routine maintenance, interactive requests, scheduled reconciliation and processor-specific work without requiring a separate scheduler for each module. Normal library browsing, reading and playback must remain responsive while background work proceeds.

| Companion | Responsibility |
|---|---|
| [INGESTION.md](INGESTION.md) | Pipeline stages, import policies, batch outcomes and publication |
| [METADATA.md](METADATA.md) | Provider budgets, datasets, reconciliation and deferred enrichment |
| [STORAGE.md](STORAGE.md) | Mount permissions, transfer integrity, retention and recovery |
| [PLUGINS.md](PLUGINS.md) | Capability registration, compatibility and plugin permissions |
| [todo_tasks.md](todo_tasks.md) | TASK-00 onward: implementation and acceptance backlog |
| [todo_ingestion.md](todo_ingestion.md) | Ingestion-specific implementation and acceptance backlog |

The platform owns execution mechanics, not domain decisions. A storage task cannot decide that an orphan may be deleted; a metadata task cannot override a protected field; a conversion task cannot select a different processor without policy authorization. Domain services own these decisions and enforce them at execution time.

## 2. Architectural invariants

- Reuse PostgreSQL and pg-boss as the durable execution infrastructure. Do not introduce Redis or another mandatory queue service merely for scheduling.
- Application records own user-visible task history and domain outcomes; queue retention must not erase them.
- Assume jobs may be delivered or attempted more than once. Side effects must be idempotent or explicitly reconciled.
- Register built-in tasks through the same versioned contracts used by module and bundled plugin tasks.
- Bound concurrency, retries, memory-intensive work, temporary storage and remote provider traffic across the instance.
- Preserve completed work through pause, cancellation, worker loss and deployment restart.
- Separate routine event-driven updates from periodic repair. Cron is not the primary mechanism for publishing new media or recording user progress.
- Maintenance is non-destructive unless a specific authorized policy permits mutation.
- No task or plugin may bypass authorization, mount ownership, metadata protection or provider budgets.
- Do not require Docker socket access, arbitrary shell execution or host process management from the administration interface.

## 3. Execution model

| Concept | Meaning |
|---|---|
| Task definition | Registered, versioned description of a supported operation |
| Schedule | Persisted trigger configuration for a task definition and scope |
| Task run | Durable user-facing execution of a task, including aggregate progress and outcome |
| Job | Bounded executable unit dispatched through pg-boss |
| Attempt | One execution of a job, including lease, timing and error information |
| Worker | Process that claims eligible jobs and executes registered handlers |
| Domain record | Authoritative business state, such as an ingest item, transfer intent or enrichment subject |

A task run can fan out into many jobs. A bulk import is one user-facing operation with linked ingestion batches and items; it does not need one visible task per file or one transaction per import. Jobs can be generated incrementally, and independent ready items may complete before the parent run settles. Child jobs must not create duplicate user notifications.

```mermaid
flowchart TD
    A[Manual / event / cron / adaptive trigger] --> B[Task registry and policy validation]
    B --> C[Durable task run and dispatch intent]
    C --> D[pg-boss queues]
    D --> E[Eligible workers and resource admission]
    E --> F[Registered domain handler]
    F --> G[Domain checkpoint and outcome]
    G --> H[Task progress and history]
    H --> I[Activity, administration and notifications]
    G --> J[Dependent work or next bounded page]
    J --> C
```

The API and worker may be separate deployment processes. Multiple workers are supported only where they can access required resources and compatible code. A single-host deployment remains a first-class configuration. Worker availability is not inferred from API availability.

## 4. Task registry and plugin-native contracts

Every task definition declares a stable namespaced identifier, contract version, owner module or plugin, display name, description, supported trigger types, validated input and configuration schemas, permissions, scope, resource requirements, concurrency and overlap keys, retry classification, progress semantics, cancellation support, and handler compatibility. Definitions also declare whether a task is destructive, requires confirmation, supports dry run, and can be scheduled unattended.

Handlers receive validated parameters, actor or service identity, correlation IDs, cancellation signal, checkpoint access and scoped domain services. They report structured progress and outcomes. They must not depend on private implementation details of another handler or directly manipulate queue internals. A processor can register several independent tasks (for example conversion, derivative cleanup and compatibility checks) without modifying central scheduler logic.

Register built-in tasks at startup; validate duplicate identifiers, incompatible versions and missing dependencies. Persist schedule references by stable ID, not function name. If a definition disappears or becomes incompatible, mark its schedules unavailable and block new execution with an actionable reason; do not silently substitute another implementation. Active work must drain or recover through a compatible handler before plugin removal or upgrade. PLUGINS.md owns installation and permission mechanics.

## 5. Durable state and dispatch

Use application-owned records for definitions where needed, schedules, task runs, job correlations, attempts or compact attempt summaries, checkpoints and worker observations. Exact table names are subject to existing schema audit. Preserve links to ingestion batch/item/stage, metadata subject, storage intent and plugin version as applicable. Avoid duplicating complete domain payloads into task history.

Persist task intent before dispatch. Use an atomic database transaction with queue insertion where supported and verified, or a transactional outbox with idempotent dispatch and reconciliation. A crash between recording intent and enqueueing must not strand work; a crash after enqueueing must not duplicate its business effect. Queue messages carry stable references and bounded parameters, not entire files, large datasets or credentials.

Use deterministic logical execution keys scoped to the task and operation, unique constraints where appropriate, and versioned checkpoints. Reconcile stale dispatch intents, expired leases and domain records on startup and periodically. Do not infer completion solely from queue acknowledgement; domain commit is authoritative. Queue cleanup and application history retention are separate policies.

Persist requested actor, scope, effective configuration revision, implementation version, trigger, scheduled occurrence, start/end timestamps, progress, outcome and reason codes. Snapshot behavior-affecting settings for reproducibility, but enforce current permissions, emergency stops, mount availability and resource/provider limits at safe boundaries. Do not store plaintext secrets in snapshots.

## 6. Lifecycle and controls

Suggested task run states: queued, running, pausing, paused, stopping, blocked, completed, partial, failed, cancelled. A waiting-for-retry job is not necessarily a failed task. Domain outcomes such as duplicate, unsupported, marked for enrichment or needs attention remain domain-specific and are summarized separately. A blocked run includes a reason and next eligible action or time when known.

| Control | Required behavior |
|---|---|
| Start / run now | Validate current scope and permissions; create a new run or return the existing conflicting run |
| Pause | Stop admitting new units; allow active units to reach a safe checkpoint |
| Resume | Continue eligible unfinished units under current safety constraints |
| Graceful stop | End the current execution at safe boundaries, retain resumable checkpoints and do not schedule further units |
| Cancel | Abandon remaining requested work, preserving already committed results and recoverable artifacts |
| Retry | Retry selected failed units with bounded policy; reuse valid artifacts |
| Restart | Resume from an appropriate safe checkpoint; do not replay successful side effects |
| Force interruption | Exceptional recovery control only where handler and deployment support it; reconcile before resuming |

Disable a schedule independently of pausing an active run. Global ingestion pause must not disable backups, recovery or unrelated user tasks. Controls are durable requests, not claims that a process has already stopped. Show pending transitions and unsupported controls explicitly. An administrator can stop accepting new worker work and drain workers; restarting a container or host remains an external deployment operation.

## 7. Scheduling and cron

Support four trigger types: event-driven, manual, ordinary cron and adaptive. Use one authoritative schedule registry and pg-boss-backed execution; avoid independent cron loops in each module. Persist schedule ID, definition, scope, validated parameters, enabled state, timezone, cron expression or adaptive policy, next eligible occurrence, missed-run policy and overlap policy. Scheduler ownership must be safe across replicas, using durable claims and unique occurrence keys.

Provide simple daily/weekly scheduling controls and advanced raw cron entry with validation and next-run preview. Use instance timezone by default and display timezone explicitly. Proposed DST semantics: skip nonexistent local times and run a repeated local wall-clock occurrence once; document and test the chosen cron implementation. Timezone changes recalculate future occurrences without replaying past work. Store actual occurrence timestamps in UTC.

Default overlap policy is one active run per conflicting scope. A scheduled occurrence blocked by an existing run may be skipped or coalesced into one pending run according to definition policy; never accumulate an unbounded backlog of identical maintenance. Manual runs obey the same overlap constraints. Missed executions default to skip or run once, depending on task purpose; recovery must not replay every missed cron tick after downtime. Maintenance windows govern admission of ordinary work, not unsafe interruption of a transfer already in progress.

Deferred metadata enrichment is the explicit adaptive exception. After each completed cycle choose a fresh random delay of 31–150 minutes, persist next eligibility, and process a small internally bounded batch. The interval is nonconfigurable. Prevent overlapping cycles across workers and missed-cycle replay. Enable/disable, pause/resume and authorized manual requests do not bypass provider budgets or change the automatic cadence. Immediate local-only work after dataset activation is separate. See METADATA.md and ING-13.

## 8. Resource admission and fairness

Provide interactive, normal, bulk and maintenance priorities. Interactive work should receive prompt service, but aging or weighted fair admission must ensure large imports and maintenance continue making progress. Reserve capacity for recovery and essential lightweight work. Avoid claiming thousands of jobs that cannot execute; page or stream discovery and use bounded fan-out with backpressure.

Resource classes should distinguish lightweight database work, filesystem I/O, CPU-heavy conversion, memory-heavy enhancement, dataset indexing and remote provider work. Apply global, class, processor, mount and scope limits where relevant. Limits are instance-wide, not multiplied by worker count. Jobs needing multiple resources acquire reservations consistently or release and retry without deadlock. Use shared storage capacity reservations and minimum-free-space rules from STORAGE.md; do not rely solely on a preflight disk check.

Provider budgets and circuit breakers are owned by METADATA.md and shared by every trigger and worker. Waiting for cooldown or a future resource window must release execution slots rather than sleep in a worker for hours. Separate permanent errors from temporary unavailability. Apply live safety limits to new admissions and active work at safe checkpoints. Zero concurrency for an optional class pauses it; essential recovery must retain a safe execution path.

Offer low-resource, balanced and performance presets. Exact concurrency, batch sizes and memory estimates require benchmarking; do not promise strict memory enforcement unless the runtime actually provides it. Host/container limits complement application admission. Administrators can tune meaningful limits, but internal heartbeat, lease, polling and transaction sizes are not ordinary settings. Test harnesses may inject a faster timing profile (`timing-profile.ts`) when `NODE_ENV=test`; that is not an administration surface. Use `FEYLORE_JOB_TIMING=production` for recovery tests that must exercise production lease semantics.

## 9. Worker health, retries and recovery

Workers advertise identity, supported handler versions, capabilities, accessible mount scope, heartbeat, active units and drain state. A worker with incompatible code or unavailable storage must not claim that work. Track last heartbeat and distinguish stale observation from confirmed process failure. Lease duration and renewal must support long conversions while allowing eventual recovery; use fencing or equivalent ownership checks so a stale worker cannot commit after a replacement takes ownership.

Classify errors as transient, rate-limited, resource-blocked, permission/configuration, invalid input, unsupported, conflict or permanent. Use bounded retries with backoff and jitter for transient errors, honor Retry-After and provider cooldowns, and avoid repeated calls for every file during systemic outages. Permanent or invalid inputs settle with actionable diagnostics rather than infinite retry. Retry exhaustion is visible and supports authorized targeted retry after correction.

On shutdown, stop claiming new work, signal active handlers and allow safe checkpoint or completion within deployment grace periods. On forced termination, reconcile leases and artifacts before reattempting. Recovery of a storage transfer uses its durable intent and verification evidence; never delete an unknown file merely because its queue job expired. Recovery of metadata applies current field protection. Recovery of conversion validates reusable artifacts and implementation compatibility. Recovery of indexing uses canonical records as source of truth.

## 10. Progress, outcomes and notifications

Report discovered, eligible, queued, active, completed, skipped, failed and blocked counts where meaningful; include bytes, throughput and estimated remaining time only when supported by observations. Discovery may expand the denominator; show indeterminate progress rather than false precision. Aggregate progress updates and avoid a database write for every tiny unit. Retain exception detail even when successful units are compacted.

A task can finish with partial results. Ingestion publishes ready media incrementally and reports final batch exceptions according to INGESTION.md. Deferred enrichment and policy skips are not failures. Systemic blocks (disk exhaustion, inaccessible mount, invalid provider credentials, repeated worker failure) should notify appropriate administrators promptly, deduplicated by cause. Routine successful maintenance is recorded in history, not delivered as a notification for each item. User-initiated tasks notify the initiating user or configured recipients, respecting library permissions. Scheduled work aggregates actionable exceptions. Notifications themselves are durable, idempotent and retryable.

## 11. Administration and activity

Provide active tasks, schedules/calendar, queues, workers, history and diagnostics views. Show task owner, scope, trigger, state, elapsed time, progress, blocked reason, retry status, last successful execution, next run, queue depth, oldest eligible job age and resource contention. Distinguish delayed jobs from runnable backlog. Allow filtering by module, task type, status, mount, batch and date; use server pagination and virtualized lists for large histories.

Task detail links to domain records and logs. Bulk imports expose grouped exceptions and targeted controls rather than rendering 200,000 success rows. Show effective schedule and resource policy, including conflicting maintenance windows and disabled modules. Provide run now, schedule enable/disable, pause/resume, graceful stop, cancel and retry according to contract and authorization. Destructive operations require explicit scope and confirmation; dry run where supported. Audit actor, action, scope and outcome. Ordinary users see their authorized activity, not instance-wide worker internals or sensitive paths.

## 12. Logging, metrics and retention

Use structured logging consistently across API, scheduler and workers; audit existing logger before selecting or replacing it. Correlate request, task run, job, attempt, worker, batch, item, stage and processor/provider identifiers. Record timestamps, duration, reason codes and relevant bounded diagnostics. Separate operational logs, durable task history and security audit. Redact credentials, tokens, signed URLs, provider payload secrets and sensitive paths as appropriate; never log raw media contents by default.

Track queue depth and age, dispatch lag, execution duration, throughput, retry and failure rates, worker heartbeat, resource saturation, temporary disk reservations and provider cooldowns. Expose useful instance diagnostics without requiring an external observability stack. Support redacted export and configurable retention/size limits. Compact routine successful job details while preserving aggregate outcomes, unresolved failures and necessary recovery evidence. Retention must not remove active leases, transfer intents or unresolved diagnostics. Avoid unbounded per-file success logging during large imports.

## 13. Default maintenance calendar

The following is a proposed versioned balanced preset, not a fixed mandatory schedule. Times are instance-local and illustrative; administrators may change ordinary cron schedules. Spread expensive operations across the week and stagger tasks within each window. Disabled modules do not schedule irrelevant work.

| Day | Proposed start | Task family |
|---|---|---|
| Monday | 02:00 | Media filesystem reconciliation, missing media review |
| Tuesday | 02:00 | Metadata cache maintenance, dataset release checks |
| Wednesday | 02:00 | Search reconciliation, artwork and derivative review |
| Thursday | 02:00 | Optional integrity sampling, orphan detection |
| Friday | 02:00 | Library statistics, goals and achievements reconciliation |
| Saturday | 02:00 | Configured backup verification and restore-readiness checks |
| Sunday | 02:00 | Temporary artifact cleanup, history and log retention |

| Other cadence | Work |
|---|---|
| Continuous/event-driven | Watchers, ingestion dispatch, incremental indexing, progress updates, notifications |
| Approximately every 5 minutes | Stale dispatch/lease recovery and worker health reconciliation (internal default) |
| Hourly | Staging reconciliation and missed watcher events |
| Adaptive 31–150 minutes | Deferred metadata enrichment |
| Daily | User/club statistics reconciliation, configured backups, lightweight consistency checks |
| Monthly, opt-in | Comprehensive integrity audit, subject to mount/hash policies |
| Manual or policy-triggered | Full index rebuild, dataset import, bulk metadata refresh, reorganization, restore test |

Weekly work supplements event-driven correctness; it does not delay new library items or user progress. A weekly metadata task is not permission for broad remote refresh. Backup schedules are enabled only after a destination and retention policy are validated. Integrity sampling is optional and must respect hash-disabled mounts. Cleanup is restricted to authorized, positively identified artifacts. If a long job extends into the next day, resource and overlap policies still apply.

## 14. Task catalog and ownership

| Owner | Registered operations |
|---|---|
| Ingestion | Discover, classify, process stage, publish, settle batch, targeted retry, recover stalled imports |
| Storage | Staging/media reconciliation, missing/orphan review, retention, temporary cleanup, derivative cleanup, integrity sampling, explicit reorganization |
| Metadata | Cache expiry/size, provider recovery, dataset check/download/verify/index/activate, alias renormalization, explicit refresh, adaptive enrichment |
| Conversion/enhancement | Registered processor execution, artifact validation and processor-specific maintenance |
| Search | Incremental indexing, reconciliation, explicit rebuild, stale index repair |
| Library | Relationship consistency, duplicate review, statistics reconciliation |
| Users | Reading/listening statistics, goals and achievements reconciliation |
| Clubs | Supported goal and membership consistency, permission-aware maintenance |
| System | Worker/dispatch recovery, database maintenance coordination, configured backups, backup verification, log/history retention |
| Plugins | Registered capability-specific tasks, subject to declared permissions and compatibility |
| Notifications | Durable delivery, retry and grouped exception summaries |

Tasks are independently registered by owners, not implemented as a monolithic maintenance handler. Database maintenance should cooperate with PostgreSQL's existing automatic maintenance; do not schedule disruptive full vacuum or reindex by default. Backups must have explicit scope, destination, credentials, retention and verification; a database-only backup is not a complete media backup. Restore operations are separate privileged workflows, not ordinary automatic maintenance. Future calendar release tracking, club federation and challenges are not implied V1 commitments.

## 15. Configuration and future setup

Use versioned schemas and reusable presets for host resources, schedules, maintenance windows and enabled task families. Presets are starting values, not permanent modes. Provide preview, validation, clone/import/export where appropriate, and safe apply without exporting secrets. Applying a preset must not silently enable destructive work, remote provider traffic or an unconfigured backup. Show differences before applying and preserve explicit overrides unless the administrator chooses replacement.

The future first-time setup wizard can compose low-resource, balanced, performance, external-manager, large-migration and offline-first configurations with module, mount and import policy settings. V1 requires the underlying configuration and validation APIs, not the wizard itself. Administrators can revisit the same settings after setup. Adaptive enrichment interval remains fixed across presets.

## 16. Security and operational boundaries

Enforce authorization when creating, scheduling, controlling and executing tasks. Scheduled service identities have explicit scopes and cannot inherit unrestricted administrator privileges by accident. Revalidate current permissions before side effects. Validate task inputs and references; never accept arbitrary handler names, executable paths or shell commands from ordinary task parameters. Plugin registration does not grant unrestricted filesystem, database or network access. V1 bundled handlers are trusted code subject to review; arbitrary third-party executable isolation is future work.

Protect credentials through references and scoped services. Restrict logs, diagnostic exports and worker details. Audit changes to schedules, resource policies, destructive tasks and privileged recovery. Do not expose Docker socket access. Ensure cancellation, timeout and retry cannot bypass storage verification, provider budgets or metadata protection.

## 17. Acceptance and release gates

- Register a new module task and bundled processor task without changing scheduler internals; reject incompatible versions and invalid configuration.
- Crash between durable intent and enqueue, and between domain commit and acknowledgement; recover without lost work or duplicate effects.
- Run multiple scheduler replicas and workers; verify one logical occurrence and instance-wide resource limits.
- Verify cron previews, timezone changes, DST, missed runs, overlap and manual execution conflicts.
- Verify adaptive enrichment persists randomized next eligibility, uses bounded batches and does not replay missed cycles.
- Pause, resume, stop, cancel and retry a large import while preserving published items and valid artifacts.
- Kill a worker during conversion and storage transfer; recover safely and reject stale commits.
- Simulate provider outage, disk exhaustion, missing mount and incompatible plugin; show blocked reasons and avoid retry storms.
- Run 50,000-book, 100,000-music and 200,000-mixed-media stress scenarios with bounded fan-out, memory, temporary disk and database growth; measure time to first publication and interactive responsiveness.
- Verify a low-resource host continues lightweight interactive work while heavy jobs run; ensure bulk and maintenance do not starve.
- Verify weekly maintenance spreads load, disabled modules are excluded and conflicting jobs do not overlap.
- Verify cleanup cannot remove active artifacts or externally managed files; missing mounts cannot cause mass record deletion.
- Verify search reconciliation, user statistics and club maintenance are idempotent and permission-aware.
- Verify backup configuration, failure reporting and restore-readiness checks against a disposable environment.
- Verify grouped exception notifications, redacted diagnostics, retention and history persistence after queue cleanup.
- Verify unauthorized task creation/control and destructive actions are rejected and audited.

Record actual throughput, queue lag, recovery time, resource peaks and UI latency against documented host profiles. Numeric performance thresholds require baseline measurements rather than invented guarantees. Cross-reference TASK-00 onward and ingestion acceptance gates; do not mark implementation complete solely because this specification exists.

## 18. Scope and verification

V1 includes shared pg-boss execution, durable task history, registry, cron/adaptive scheduling, resource controls, lifecycle/recovery, administration, structured logging, weekly maintenance presets and registered domain tasks. V1 foundations support the future setup wizard and external executable plugins. Arbitrary external executables, distributed host orchestration, automatic host/container restart and advanced federation tasks are not V1 requirements.

Audit existing pg-boss version and APIs, queue producers, worker deployment, migrations, logger, scheduler semantics, database backup tooling and module services before implementation. Reuse existing working infrastructure. The exact state names, dispatch mechanism, lease/fencing implementation, cron times, DST behavior and resource presets are proposed implementation decisions. Validate them against actual library behavior and deployment constraints. TASK-04.10 in the existing backlog incorrectly references ING-12; deferred enrichment is ING-13. Correct during backlog reconciliation. No existing files or repository code are changed by this specification.


## Application release checks

[Wave D Update](ADMINISTRATION-WAVE-D.md#informational-updates) registers system.updates.check with instance overlap scope, existing maintenance resources, cooperative cancellation and one attempt. The optional builtin:update-check schedule is a normal shared cron/interval schedule with the editing actor’s authority. Persisted cooldown and a separate bounded check lock limit outbound requests across manual and scheduled calls. Release observations are informational and notifications deduplicate by release/channel/recipient. No separate scheduler, update executable, Docker/socket access or host orchestration is introduced.
