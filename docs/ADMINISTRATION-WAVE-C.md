# Administration Wave C — operations and bundled extensions

Continues from `6014d8e62b2c85371f0d72d4efc505a112930eae`. This wave extends the existing task registry, pg-boss dispatcher, fenced attempts, resource policy, capability registry, reports and administration shell. Dashboard and Status remain intentional placeholders. Wave D, new integrations, external executable installation, large-library tuning and comprehensive release acceptance are excluded.

## Operations and schedules

Tasks & jobs links registered definitions, measured observations, active/pending history, workers, resource configuration and ingestion reports. Durable ingestion items, pending application executions and dispatched pg-boss deliveries are explicitly separate layers. Monitoring never creates jobs to represent discovered items. History returns delivery identity, admission/retry eligibility time, attempt count, progress, control state, parent/child links and immutable configuration/implementation evidence. Child pages use the existing cursor contract. Execution attempts have their own bounded drilldown/export; operational logs have a separate surface.

Failure groups describe the current page, not global totals. Selected eligible ordinary task failures reuse the existing authorized `/jobs/:id/retry` operation sequentially. Each result is acknowledged; mixed accepted/rejected results are reported. Ingestion and enrichment retain domain retry/reprocessing and grouped report actions rather than a generic replay operation. Cancel/stop/pause/resume retain existing ownership and safe boundaries.

Schedule pages additionally show effective availability, overlap restrictions, missed-run policy and the previous retained scheduled outcome/duration with its history link. Maintenance presets remain editable. Deferred enrichment remains adaptive with no interval editor. Completed runs and unresolved attempt evidence remain independent of pg-boss retention.

## Measurement semantics and cost

`jobs/monitoring.ts` takes an on-demand read-only repeatable-read observation with a three-second statement timeout. The authorized API shares an in-flight/cached observation for 30 seconds. Tasks refresh every 30 seconds while visible, prevent overlapping refreshes, and preserve bounded cursor filters. Logs refresh on demand. Historical samples contain at most 5,001 records; truncation, sample size, measurement window and observation time are visible.

| Observation | Meaning and limit |
| --- | --- |
| Pending/dispatched/active executions | Current application records; pending means queued without a delivery ID |
| Queue depth and oldest age | Current pg-boss created/retry/active deliveries for registered queues, age in seconds |
| Oldest pending execution | Application execution creation age in seconds, independent of queue retention |
| Ingestion sample | Latest 5,001 durable items; queued/waiting/published counts describe this sample, not a whole-library total |
| Publication throughput | Completed publication-stage attempts in the last hour divided by 60, including explicit partial-sample warning |
| Failure rate | Transient/permanent outcomes divided by finished attempts started in the last hour |
| Retry rate | Finished attempts with an earlier attempt for the same run, divided by finished attempts in the sample |
| Stage/processor duration | Average elapsed milliseconds for finished sampled stage attempts started in the last hour |
| Worker health | Last heartbeat, handler set, draining state; stale after 30 seconds; at most 100 workers |
| Admission usage | Admitted executions by workload class and processor; does not claim measured CPU/RAM |
| Temporary reservations | Recorded extraction-root/conversion/alignment workspace ceilings, in bytes |
| Temporary artifacts | Recorded nonretired temporary artifact sizes excluding workspace reservations; not a physical directory traversal |
| Available capacity | `statfs` on this API process host's temporary filesystem, or unavailable; actual destination checks remain in storage services |

Configured global/class/processor limits and temporary/free-space settings remain in `administration.resources.v1`, alongside observations on Resources. Provider failures, budgets, cooldowns, cache and dataset diagnostics remain in the existing authorized Metadata surfaces, linked from monitoring. Maintenance outcomes remain in owned durable reports. Missing metrics are unavailable, never invented zeroes. Definition last-start values use the latest 5,001 retained attempts and explicitly say when no recent observation exists.

Indexes support bounded history samples and child pages. Current-state aggregate queries can still require work proportional to active/pending records or retained temporary artifacts; the timeout prevents an unrestricted request from occupying a connection indefinitely. No time-series service, periodic metric writer, per-file queue row, or new orchestration system is introduced. These controls are not a 200k-item performance acceptance result.

## Logging, retention and diagnostics

`OperationalLogs` forwards controlled structured events to the existing Fastify/Pino logger and stores an allowlisted diagnostic projection. It accepts only bounded event/component identifiers, known correlation identifiers, safe reason/outcome/stage/processor/provider/task/resource codes, and finite duration/count values. Raw errors, request payloads, credentials, authorization headers, arbitrary paths and configuration cannot enter its diagnostic projection. The HTTP logger redacts authentication headers and excludes query strings from its request serializer.

Task failures correlate run, attempt, queue delivery, worker, item/batch and latest stage/processor where applicable. Ingestion watcher/reconciliation, enrichment dispatch, worker sweeps and notification-handler failures use the same projection. Routine per-file successes are not persisted. Repeated infrastructure events without a run ID are sampled once per minute per component/event; this is sampling, not a measured repetition count. Provider-specific classified failure evidence remains in the provider infrastructure and stage reports.

Operational diagnostics have configurable 1–365 day retention and a strict 100–100,000 row cap, defaulting to 14 days/10,000 rows. Controlled row size also bounds retained payload storage. A shared advisory lock serializes insertion/retention/configuration changes. Retention runs after insertion, on explicit settings save, and during the existing worker's minute retention pass. It does not delete task failure attempts, ingestion failure checkpoints, unresolved maintenance reports or security audit records. PostgreSQL physical allocation/VACUUM remains database administration, not a promised exact byte cap.

Logs support severity/component/time/run filtering, cursor pagination (50 default, 100 maximum) and page-sized JSON export with `private, no-store` and continuation metadata. They expose application records only, never arbitrary host files or Docker socket data. Durable attempts/export remain separately available from history.

Standard Compose now rotates application stdout via Docker's existing `json-file` driver: `FEYLORE_LOG_MAX_SIZE=10m` and `FEYLORE_LOG_MAX_FILES=3` by default. Native/service-manager deployments must configure their own stdout rotation. No log collector or mandatory service was added. Startup/CLI/vendor diagnostics are not imported as searchable application events.

Deployment changes are additive migrations `0089_administration_wave_c` (operational events and observation indexes) and `0090_operations_observation_indexes`, plus Compose stdout rotation and structured runtime logging. Applied migration semantics, package/runtime versions, dependency lists and image composition are unchanged. No image build or publication was performed.

## Resources and enforcement

The existing admission service already enforces global, workload-class and configured processor limits, interactive priority, independent conversion/alignment capacity and provider budgets. Conversion/alignment reservations already reread live resource settings and check actual destination free space. Archive extraction now also rereads the administrator's current temporary ceiling and free-space threshold under the existing reservation lock, before creating output. It honors the lower deployment/admin budget and reserves expected expanded bytes. Source files remain unchanged on denial.

Capability availability is reread at task admission, task delivery, ingestion stage boundaries and capability execution. Policy/profile validation refreshes it before accepting new selections. Active calls drain through their existing ownership/cancellation boundaries; disabling does not kill an arbitrary subprocess mid-write or reinterpret a cached verified artifact. A disabled default discovered during classification/extraction records a blocked stage and actionable review rather than being silently skipped or published. Re-enable and the existing owning group retry recover the same durable item. Item retry now rejects a still-live owner and concurrent duplicate retries, preventing old cleanup from overwriting a new queued state. Lower concurrency limits constrain subsequent admission rather than pretending to shrink already running work.

TASK-03.05/09 retain broader processor/mount/long-I/O and exhaustive filesystem acceptance. This wave does not certify network filesystems, host-power-loss behavior, every processor, every mount, or immediate interruption of a long I/O call.

## Plugins and integrations

`PluginAdministration` projects installed/discovery inventory from the live capability registry and associated task definitions. One plugin can expose multiple independent capabilities. Inventory includes implementation/contract versions, modules/formats, permissions, dependencies, resource/cancellation declarations, runtime availability, selected settings links and task references. Metadata availability/configuration is projected from the existing Metadata service. Themes come from the existing declarative theme registry. Discovery is informational bundled discovery, not a remote executable marketplace.

Availability states distinguish bundled available, bundled disabled, optional runtime required, unavailable and planned/unsupported registered providers. An unregistered/incompatible implementation cannot be installed through these APIs. Required verification/publication/integrity gates cannot be disabled. Optional Storyteller alignment absence remains explicit and does not disable bundled conversion. No models, dependencies or runtimes are downloaded. Optional processor distribution remains subject to its existing licensing gate.

Impact previews show explicit profile/module references, dependent capabilities, directly associated scheduled tasks and selected pending/active executions. Default-route module contexts are also identified as potentially affected; explicit-reference counts are not advertised as an exhaustive default-routing simulation. A stale preview/settings revision is rejected. Disabling writes availability configuration only: canonical records, published representations, user progress/history and immutable implementation provenance are preserved. New incompatible calls are rejected without silent substitution. Provider controls/credentials, stage selection/configuration, task scheduling and theme preferences remain in their owning services. Upgrade/removal are application-deployment operations, not runtime executable management.

Instance Integrations projects only registered implemented personal account operations. Hardcover review posting reuses Ratings availability/settings and the encrypted personal credential service. Administrators control availability and permitted explicit posting behavior without viewing personal tokens. Personal Connections provides user-scoped connection state, token save and local revocation; revocation remains possible after instance disablement. Existing posts/reviews/history are preserved. Disabling prevents new posts through the existing execution service. Hardcover metadata lookup credentials remain separate in Metadata. Instance-wide personal posting telemetry is unavailable; individual outcomes remain on owned reviews. Other services, account synchronization, federation and sharing do not gain nonfunctional controls. KOReader's existing authenticated protocol remains unchanged.

## Functional validation — 2026-12-08

Validation uses dedicated disposable PostgreSQL 16 databases on localhost port 5543. Native Node 26 executes the repository's installed tools directly because the sandbox cannot acquire pnpm's package-manager store lock. Windows Vite/tsx helpers required sandbox escalation after `spawn EPERM`; automatic review was temporarily unavailable due to account usage limits. Docker Desktop also stopped during validation and was restarted before continuing. No production database or real user media was used.

| Actual command (database/fixture environment omitted) | Observed result |
| --- | --- |
| `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/administration-wave-c.test.ts` | 15 passed, no skips: observations, worker/rates, authorization, redaction/retention, authoritative profile/module impact references, independent availability, mandatory gate, media/progress preservation, credential separation, live archive ceilings, owner-drain retry and real default-disable/group-retry publication recovery |
| `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/administration-wave-c-migration.test.ts` | 1 passed: populated Wave B upgrade, preserved failure/attempt fields, concurrent/repeated startup and new tables/indexes |
| `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/job-execution.test.ts tests/processing-policy-api.test.ts` | 17 passed, no skips: representative real-worker/resource/recovery and policy API regressions |
| `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/administration-wave-c.test.ts tests/task-platform.test.ts` | Earlier combined run: task-platform 9 passed; Wave C exposed fixture/observation issues corrected in the final 15-case run. This is not represented as a passing combined run |
| `node node_modules/vitest/vitest.mjs run --config vitest.unit.config.ts tests/ingestion-capabilities.test.ts tests/admin-sections.test.ts tests/admin-search.test.ts tests/theme-registry.test.ts tests/metadata-administration-labels.test.ts` | 20 passed/1 failed initially; existing `scan`→Tasks discovery assertion exposed missing search keywords. Narrow correction rerun `tests/admin-search.test.ts`: 4 passed. All 21 distinct selected unit cases pass across these runs |
| `node tests/administration-wave-c-browser-smoke.mjs` | 40 desktop/mobile route/theme observations passed at 1440×900 and 390×844 in light/dark. Ten destinations include legacy Tasks & jobs, definitions, schedules, history, logs, resources, Installed, Discovery, instance Integrations and personal Connections |
| `FEYLORE_SMOKE_ACTIONS_ONLY=true node tests/administration-wave-c-browser-smoke.mjs` | Final action checks passed: disable/re-enable independent capability, keyboard Tab/Enter disclosure, log filtering and bounded export, encrypted personal connection save, and revocation while instance disabled. Fixture availability and route-commit waits make repeat runs independent of earlier action state |

Early checks found and corrected the pg-boss timestamp column, integration label schema, fixture isolation/type errors, a stage-only test that inadvertently allowed disabling the mandatory EPUB validator, and an actual retry-before-owner-drain race. Recovery testing also confirmed grouped intake must use its owning group retry; a premature item retry leaves that group's intentional review gate in place. The existing assertions were retained or strengthened; no platform skips or tag exclusions were added. Browser harness failures were a CSRF fixture-origin mismatch, event timing and a stale disabled-instance fixture; these were corrected without weakening the expected behavior. Screenshots remain ignored local evidence in `.acceptance/wave-c/`; representative desktop/dark and mobile/light views were inspected.

Final checks passed: `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`, the same command for `tsconfig.server.json`, ESLint on changed source/tests, Prettier on changed supported code/config files, `node scripts/check-migrations.mjs` (91 entries), and `git diff --check`. `docker compose -f compose.yaml --env-file .env.example config --quiet` passed with explicit disposable values for its required secrets; the first invocation correctly rejected missing required values. No full-suite, exhaustive assistive-technology, large-library, all-filesystem or release acceptance claim is made.

The existing music API-import HTTP 403 and native-Windows backup failures remain unresolved in `todo_ingestion.md` and `todo_tasks.md`. They are not classified as fixed by this wave. No Docker application image build, comprehensive release matrix, push, publication or release tag is part of this milestone.
