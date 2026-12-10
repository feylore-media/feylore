# Feylore — Administration implementation backlog

**Specification:** [ADMINISTRATION.md](ADMINISTRATION.md)  
**Companions:** [todo_ingestion.md](todo_ingestion.md), [todo_tasks.md](todo_tasks.md)

**Wave D reconciliation (2026-12-08):** [Every ADMIN-00–17 requirement is classified individually](ADMINISTRATION-WAVE-D.md#requirement-by-requirement-disposition), with a [consolidated functional handoff](ADMINISTRATION-WAVE-D.md#remaining-functional-handoff) separated from performance, platform and release acceptance. Checked items describe supported implemented behavior; IA/UV1 acceptance items remain unchecked. No consolidated functional acceptance is claimed.

Waves A–D implement the applicable configuration, storage, ingestion, Metadata, Operations, Extensions and System administration surfaces. Dashboard and Status are intentional placeholders. Unchecked items require their individual implementation/acceptance disposition, not a replacement page. Reuse working components, services and settings. Stable IDs must not be renumbered after adoption. V1 unless explicitly deferred or marked for evaluation.

**Configuration foundation evidence (2026-12-05; conversion check 2026-12-06):** Eight permission-filtered groups and all 35 approved navigation destinations are represented by `src/shared/admin-sections.ts`; the responsive collapsible shell is in `AdminPages.tsx`. Named ingestion profiles, versioned preset documents, effective previews and resource settings use validated shared contracts and authorized API routes. Metadata General, Providers, Priority, Formatting, Datasets and Cache pages reuse existing APIs; the pipeline shows ten stages and registry availability, with editable module defaults on applicable stage pages and conversion defaults in stage 06. The superseded Processing screen and route were removed. The profile editor exposes routing, naming, file operations, enrichment and conversion overrides. Foundation API tests passed 8/8 and worker snapshot testing passed 1/1; typecheck, lint and production frontend build passed. `tests/admin-browser-smoke.mjs` passed again against an isolated local server in Edge at desktop and mobile sizes with editing, cancel, save and resource-limit restoration; it additionally verified that MOBI Stage 06 offers Foliate and the EPUB validator. Browser testing did not cover every configuration form or screen reader announcements. Wave A subsequently adds registered hook controls, upgrade coverage, stale-edit guards and representative desktop/mobile acceptance; see [Wave A evidence](ADMINISTRATION-WAVE-A.md). The conversion work adds registered Foliate format pairs through these same controls; `tests/processing-policy-api.test.ts` passed 9/9 in Linux Docker amd64, including incompatible-pair rejection and inherited resource preview.

**Storage policy milestone (2026-12-06):** Stage 08 has an assigned-destination/naming preview with provisional metadata and collision status. Stage 09 and Import policies reuse one authoritative storage/retention form and draft presets. Storage exposes per-mount operation capabilities, with hardlinks off by default. Completed intake supports targeted reprocessing. [Evidence and explicit remaining acceptance](INGESTION-STORAGE-POLICIES.md) distinguish implemented forms from complete ADMIN-05/09 acceptance. Wave A completes mount inventory/detail, impact-guarded unused registration removal, capability explanations and representative browser checks. Broader accessibility/platform acceptance remains explicit in [Wave A evidence](ADMINISTRATION-WAVE-A.md).

## Ownership and sequencing

Automatic/deferred enrichment backend contracts, module thresholds, subject status and authorized controls are implemented; see [implementation and validation](METADATA-ENRICHMENT.md). Wave A exposes applicable Stage 05 eligibility and links authoritative metadata controls. Wave B exposes the implemented Metadata configuration and operational controls; see the Wave B evidence in ADMINISTRATION.md.

- ADMIN-00–03: audit, shared shell/components and migration; can begin before new backend capabilities land.
- ADMIN-04–09: overview, library and ingestion; depend on applicable ING-03–20 and storage services.
- ADMIN-10–12: metadata surfaces; depend on ING-08–13 and shared metadata services.
- ADMIN-13–14: operations; depend on TASK-01–08 and TASK-15.
- ADMIN-15: extensions; depend on ING-05, TASK-14 and PLUGINS.md.
- ADMIN-16–17: access, system and release acceptance.

Foundation reconciliation after `640fdb9` is recorded in [cross-module evidence](INGESTION-CROSS-MODULE.md#foundation-reconciliation-and-storage-independence). TASK-04.10 correctly refers to ING-13 (deferred enrichment), not ING-12 (datasets). Shared backend persistence/execution and fixed adaptive deferred-enrichment scheduling are implemented; general schedules, resource presets, reporting and storage-policy controls are now implemented; see [maintenance](MAINTENANCE-IMPLEMENTATION.md) and [Wave A](ADMINISTRATION-WAVE-A.md). These findings do not complete administration UI requirements.

Final foundation validation passed 144 PostgreSQL/real-worker cases and the final 14-case processing-policy/storage API check; see [specific evidence and platform limits](INGESTION-CROSS-MODULE.md#foundation-acceptance-2026-12-04). Mount registration exposes external/read-only hash policy and libraries accept managed derivative routing. Existing task and configuration controls now cover those applicable paths; broader monitoring and release acceptance remain separate.

Backend work remains in its owning backlog. UI requirements here reference ING-20, TASK-06 and TASK-07 rather than create competing implementations. Do not mark a backend capability complete merely because its UI exists. Unsupported controls must show honest unavailable states. Record evidence and dependencies per item.

Automatic grouping is now a backend processing-policy capability using existing ingestion groups and review outcomes; see [implementation evidence](INGESTION-CROSS-MODULE.md#automatic-grouping). Wave A exposes its supported grouping defaults, sources and review/report links without replacing inference behavior.

## ADMIN-00 — Audit and scope

- [x] **ADMIN-00.01** Inventory admin routes, React components, configuration APIs and permissions
- [x] **ADMIN-00.02** Map current UI redesign components and theme tokens to admin needs
- [x] **ADMIN-00.03** Capture populated and empty desktop/mobile visual baselines
- [x] **ADMIN-00.04** Inventory persisted settings, defaults, credentials and migration risks
- [x] **ADMIN-00.05** Map existing Processing, Providers, Priority, Formatting, Ratings, Conversion and Jobs features
- [x] **ADMIN-00.06** Reconcile ADMINISTRATION.md with master todo and V1 scope
- [x] **ADMIN-00.07** Cross-reference ING-20, TASK-06 and TASK-07; assign backend ownership
- [x] **ADMIN-00.08** Record unsupported features and explicit placeholders

**Acceptance:** Existing code paths, settings and test evidence mapped; no working functionality assumed missing.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). Closure applies to the implemented V1 capability set; unsupported implementations and broader acceptance limits are explicit.

## ADMIN-01 — Shared shell and navigation

- [x] **ADMIN-01.01** Implement eight navigation groups in approved order
- [x] **ADMIN-01.02** Move Configuration and Appearance to Overview
- [x] **ADMIN-01.03** Keep Dashboard and Status as intentional placeholders
- [x] **ADMIN-01.04** Implement collapsible groups with persistent expansion and active route reveal
- [x] **ADMIN-01.05** Implement responsive admin navigation drawer and accessible keyboard controls
- [x] **ADMIN-01.06** Add consistent page headers, breadcrumbs and contextual detail routes
- [x] **ADMIN-01.07** Preserve deep links, browser history and nonsecret selection context
- [x] **ADMIN-01.08** Filter navigation by permissions without relying on UI for authorization
- [x] **ADMIN-01.09** Fix untranslated module labels and inconsistent tab styles
- [x] **ADMIN-01.10** Reuse shared theme tokens and components from ongoing UI redesign

**Acceptance:** All 35 primary pages are reachable in approved order, including two honest placeholders.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). Closure applies to the implemented V1 capability set; unsupported implementations and broader acceptance limits are explicit.

## ADMIN-02 — Shared configuration components

- [x] **ADMIN-02.01** Build reusable module, file-type, mount and policy selectors
- [x] **ADMIN-02.02** Preserve selector context across relevant pages
- [x] **ADMIN-02.03** Implement inherited, explicit, restricted, unavailable and mandatory indicators
- [x] **ADMIN-02.04** Show source of effective values and reset-to-inherited action
- [x] **ADMIN-02.05** Reuse shared schema-driven fields with specialized editors when needed
- [x] **ADMIN-02.06** Implement explicit save/cancel and unsaved-change protection
- [x] **ADMIN-02.07** Show server-side validation errors and concurrent edit conflicts
- [x] **ADMIN-02.08** Provide loading, empty, unavailable and error states
- [x] **ADMIN-02.09** Implement safe confirmation and impact previews for broad changes
- [x] **ADMIN-02.10** Provide reusable search/filter, pagination and virtualized table patterns
- [x] **ADMIN-02.11** Support nonsecret versioned configuration import/export and validation
- [x] **ADMIN-02.12** Ensure keyboard, focus, contrast and mobile layout accessibility

**Acceptance:** Forms use authoritative APIs and explain inheritance, errors and effective values.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). Catalog lists are bounded (mount pages 32; profile documents at most 256); virtualization is conditional and is not added for these small configuration lists. General large operational-list virtualization remains outside Wave A.

## ADMIN-03 — Administration implementation and legacy removal.

- [x] **ADMIN-03.01** Map Processing to Pipeline overview and Import policies
- [x] **ADMIN-03.02** Move Book conversion into stage 06
- [x] **ADMIN-03.03** Move file metadata persistence from Providers to Metadata General
- [x] **ADMIN-03.04** Retain provider enablement, credential editing and connection testing
- [x] **ADMIN-03.05** Retain field source ordering and matching preferences
- [x] **ADMIN-03.06** Retain language, genre hierarchy, aliases, tags and custom fields
- [x] **ADMIN-03.07** Retain Ratings, Users, Roles and Audit log
- [x] **ADMIN-03.08** Map Jobs to Operations pages without losing supported controls
- [x] **ADMIN-03.09** Implement and test versioned idempotent configuration migrations where needed
- [x] **ADMIN-03.10** Verify existing secrets, theme preferences and naming patterns remain intact

**Acceptance:** Existing settings and functionality survive migration and reload.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). Provider secrets, naming, themes and user state remain in their existing stores; migration 0088 only extends mount administration. Obsolete auto-save/display-only storage UI is removed.

## ADMIN-04 — Overview and modules

- [x] **ADMIN-04.01** Provide navigable Dashboard and Status placeholders with useful existing links
- [x] **ADMIN-04.02** Migrate general instance configuration and locale/timezone settings
- [x] **ADMIN-04.03** Explain schedule implications of timezone changes
- [x] **ADMIN-04.04** Reuse existing Appearance and theme preview controls
- [x] **ADMIN-04.05** Preserve user theme overrides and link registered themes to Plugins
- [x] **ADMIN-04.06** Build Modules overview with enabled and available states
- [x] **ADMIN-04.07** Provide module detail pages for general domain configuration
- [x] **ADMIN-04.08** Show supported capabilities without implying unsupported reader/playback support
- [x] **ADMIN-04.09** Preview module disablement effects on active work and schedules
- [x] **ADMIN-04.10** Ensure module disablement does not delete records or media

**Acceptance:** General settings and module controls have clear ownership.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). Closure applies to the implemented V1 capability set; unsupported implementations and broader acceptance limits are explicit.

## ADMIN-05 — Storage administration

- [x] **ADMIN-05.01** Build mount inventory with role, path, modules, availability and capacity
- [x] **ADMIN-05.02** Provide individual mount detail and configuration pages
- [x] **ADMIN-05.03** Expose external manager designation and in-place processing defaults
- [x] **ADMIN-05.04** Expose permissions, hash policy and per-mount hardlinks default off
- [x] **ADMIN-05.05** Expose destination assignments, naming references and retention constraints
- [x] **ADMIN-05.06** Reuse naming pattern editor and provisional expansion preview
- [x] **ADMIN-05.07** Validate mount paths, overlapping roots and runtime access via storage service
- [x] **ADMIN-05.08** Distinguish unavailable mounts from empty mounts
- [x] **ADMIN-05.09** Preview mount disable/removal impact without implicit file deletion
- [x] **ADMIN-05.10** Link scans and reconciliation to registered tasks
- [x] **ADMIN-05.11** Show applicable import profiles and effective restrictions

**Acceptance:** Mount details explain ownership, permissions and effective import behavior.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). Closure applies to the implemented V1 capability set; unsupported implementations and broader acceptance limits are explicit.

## ADMIN-06 — Pipeline overview and policies

- [x] **ADMIN-06.01** Replace read-only Processing cards with effective pipeline overview
- [x] **ADMIN-06.02** Add module, actual file type, policy and optional mount selectors
- [x] **ADMIN-06.03** Show all ten stages, selected operations, hooks and skip/defer reasons
- [x] **ADMIN-06.04** Show effective destination, ownership, retention and remote eligibility
- [x] **ADMIN-06.05** Link each stage with context preserved
- [x] **ADMIN-06.06** Build named versioned policy list, create/edit and clone flows
- [x] **ADMIN-06.07** Support file-type targeting, module/mount assignment and explicit priority
- [x] **ADMIN-06.08** Expose profile settings through shared domain controls
- [x] **ADMIN-06.09** Show conflicting routes and missing dependencies before activation
- [x] **ADMIN-06.10** Implement policy import/export without secrets
- [x] **ADMIN-06.11** Implement server-backed dry run without media writes or remote lookups
- [x] **ADMIN-06.12** Show provisional metadata-dependent paths and collision warnings
- [x] **ADMIN-06.13** Explain snapshot behavior for active imports and live safety constraints
- [x] **ADMIN-06.14** Link actual batch progress and exception review to shared task views

**Acceptance:** Administrator can explain an EPUB or external file route without executing it.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). Closure applies to the implemented V1 capability set; unsupported implementations and broader acceptance limits are explicit.

## ADMIN-07 — Stage page framework

- [x] **ADMIN-07.01** Create shared stage header, input/output summary and context selectors
- [x] **ADMIN-07.02** Render compatible registered operations and implementations
- [x] **ADMIN-07.03** Support one primary/replacement per operation and ordered before/after hooks
- [x] **ADMIN-07.04** Provide accessible reorder controls and explicit position tags
- [x] **ADMIN-07.05** Validate dependencies, compatibility and permissions before save
- [x] **ADMIN-07.06** Show unavailable implementations with reasons; never silently substitute
- [x] **ADMIN-07.07** Render registered configuration schemas and specialized editors
- [x] **ADMIN-07.08** Show mandatory locked core checks and optional skip/defer controls
- [x] **ADMIN-07.09** Expose failure policies and inherited resource references
- [x] **ADMIN-07.10** Reuse metadata, storage and task settings rather than duplicating persistence
- [x] **ADMIN-07.11** Provide effective policy preview on each stage

**Acceptance:** Each stage uses common controls while preserving its own operations and core gates.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). No optional hook is invented where the bundled registry lacks one. Compatible reviewed test capabilities prove runtime ordering; mandatory core gates cannot be selected out.

## ADMIN-08 — Stage-specific pages 01–05

- [x] **ADMIN-08.01** 01: expose intake adapters, watched sources, grouping and stability policy
- [x] **ADMIN-08.02** 01: expose configurable browser soft limit default 10 without mount import cap
- [x] **ADMIN-08.03** 02: expose format validation, classification and ambiguous/unsupported handling
- [x] **ADMIN-08.04** 03: expose metadata, identifier, technical and artwork extraction capabilities
- [x] **ADMIN-08.05** 04: expose identity matching, duplicate policy and review rules
- [x] **ADMIN-08.06** 04: show hash availability and link shared edition matching settings
- [x] **ADMIN-08.07** 05: expose provider selection, reconciliation and persistence references
- [x] **ADMIN-08.08** 05: show bulk lookup eligibility, completeness and deferred enrichment policy
- [x] **ADMIN-08.09** 05: link General, Providers, Priority, Datasets and Cache pages

**Acceptance:** First five stages expose their supported capabilities and shared settings.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). The existing two-second watcher stability safeguard is exposed accurately; no new tunable polling system is introduced.

## ADMIN-09 — Stage-specific pages 06–10

- [x] **ADMIN-09.01** 06: migrate existing conversion configuration and target format selection
- [x] **ADMIN-09.02** 06: expose Storyteller only as verified capability or clearly planned integration
- [x] **ADMIN-09.03** 06: expose skip compliant, output validation and conversion failure policy
- [x] **ADMIN-09.04** 07: expose supported enhancement operations, companions and deferral

Stage 07 now exposes Storyteller CTC policies through existing module defaults and profiles, explicit capability availability, confirmed companion IDs, remote connection testing and an independent alignment resource limit. Remote authorization and secret files are installation-level configuration. Desktop/mobile Stage 07 checks passed in both themes, including installed/unavailable states, missing local models, connection testing and automatic-off defaults. Real-worker interruption and recovery acceptance passed. See [alignment evidence](PUBLICATION-ENHANCEMENT-FEASIBILITY.md).
- [x] **ADMIN-09.05** 07: show resource constraints and Media Overlay capability independently
- [x] **ADMIN-09.06** 08: expose naming references, routing, collisions and provisional paths
- [x] **ADMIN-09.07** 09: expose transfer mode, hash, verification and retention restrictions
- [x] **ADMIN-09.08** 09: show mandatory safe commit protocol and external reference route
- [x] **ADMIN-09.09** 10: expose notification recipients and exception-focused reporting policy
- [x] **ADMIN-09.10** 10: show incremental publication and mandatory canonical registration
- [x] **ADMIN-09.11** Verify external Arr policy preview skips unauthorized source mutation

**Acceptance:** Later stages respect ownership, verification and incremental publication.

**Wave A evidence:** [Audit, owning code paths, configuration/mount safety, per-stage behavior, targeted tests and platform limits](ADMINISTRATION-WAVE-A.md). Closure applies to the implemented V1 capability set; unsupported implementations and broader acceptance limits are explicit.

## ADMIN-10 — Metadata General and Providers

- [x] **ADMIN-10.01** Build General with module defaults and consensus/weighted selection
- [x] **ADMIN-10.02** Move persistence options to General; distinguish database/file/sidecar
- [x] **ADMIN-10.03** Show mount restrictions on physical writeback
- [x] **ADMIN-10.04** Expose matching, completeness and refresh policies
- [x] **ADMIN-10.05** Show mandatory user authority and protected explicit clears
- [x] **ADMIN-10.06** Show canonical alias application and unknown genre handling
- [x] **ADMIN-10.07** Expose deferred enablement, pending count and fixed 31–150 minute interval
- [x] **ADMIN-10.08** Extend provider list with capabilities, field coverage and availability
- [x] **ADMIN-10.09** Preserve credential configuration and budgeted connection testing
- [x] **ADMIN-10.10** Show disabled, unsupported, missing credentials and rate-limited states
- [x] **ADMIN-10.11** Separate provider credentials from user account integration credentials
- [x] **ADMIN-10.12** Redact stored secrets in UI, diagnostics and exports

**Acceptance:** Shared metadata settings work across ingestion and manual refresh.

**Wave B functional evidence (2026-12-07):** [Owning code, validation, supported subject families and remaining acceptance](ADMINISTRATION.md#wave-b-functional-implementation). Closure covers existing implemented capabilities. Physical writing remains Books EPUB/sidecar only; no external ratings aggregation service or additional provider/dataset adapters is implied. Preview has separate stored-evidence and explicitly authorized provider-comparison actions. Broader compatibility, platform, performance and release acceptance remain open.


## ADMIN-11 — Priority, aggregation and vocabulary

- [x] **ADMIN-11.01** Extend source-order table with strategy and provider/field weights. Backend matching-rules validation, persistence and shared resolution are implemented; Wave B now exposes strategy, provider weights, field weights and collection-compatible overrides. See [provider implementation evidence](METADATA-PROVIDERS.md).
- [x] **ADMIN-11.02** Expose deterministic tie preferences and field-specific rules
- [x] **ADMIN-11.03** Show exact identifier/edition matching and abstentions
- [x] **ADMIN-11.04** Implement reconciliation preview from existing evidence
- [x] **ADMIN-11.05** Support explicitly requested budgeted lookup preview without writes
- [x] **ADMIN-11.06** Show raw/normalized candidates, independent sources, scores and chosen value
- [x] **ADMIN-11.07** Show protected fields and user authority without ordinary voting
- [x] **ADMIN-11.08** Retain language, genre, tag and custom field tabs
- [x] **ADMIN-11.09** Support hierarchy search, module filters and term counts
- [x] **ADMIN-11.10** Support alias management and safe merge/delete/move previews
- [x] **ADMIN-11.11** Validate cycles, duplicate aliases and conflicting mappings
- [x] **ADMIN-11.12** Offer targeted alias renormalization through registered tasks
- [x] **ADMIN-11.13** Preserve custom field types, scope and validation
- [x] **ADMIN-11.14** Retain Ratings and distinguish provider aggregates from personal ratings

**Acceptance:** Reconciliation is explainable and existing canonical vocabulary is preserved.

**Wave B functional evidence (2026-12-07):** [Owning code, validation, supported subject families and remaining acceptance](ADMINISTRATION.md#wave-b-functional-implementation). Closure covers existing implemented capabilities. Physical writing remains Books EPUB/sidecar only; no external ratings aggregation service or additional provider/dataset adapters is implied. Preview has separate stored-evidence and explicitly authorized provider-comparison actions. Broader compatibility, platform, performance and release acceptance remain open.


## ADMIN-12 — Datasets, cache and API protection

- [x] **ADMIN-12.01** Build dataset inventory with active version, source, size and status
- [x] **ADMIN-12.02** Expose latest download, registered/custom mirror and local archive import
- [x] **ADMIN-12.03** Expose manual/notify/automatic update policies where supported
- [x] **ADMIN-12.04** Show disk requirements, download/index progress and cancellation
- [x] **ADMIN-12.05** Show actual integrity evidence and previous version on failed activation
- [x] **ADMIN-12.06** Link dataset tasks and diagnostics
- [x] **ADMIN-12.07** Build cache metrics, freshness, retention and maintenance controls
- [x] **ADMIN-12.08** Show shared provider budgets, concurrency, circuit state and cooldown
- [x] **ADMIN-12.09** Expose module bulk thresholds and remote lookup policies
- [x] **ADMIN-12.10** Distinguish no match from transport/auth/rate-limit failure
- [x] **ADMIN-12.11** Show deferred queue and unresolved review links
- [x] **ADMIN-12.12** Verify manual refresh and test connections cannot bypass provider budgets

**Backend evidence:** Provider PATCH accepts validated infrastructure settings; authorized GET returns policy and shared control state. Single/bulk cache bypass requires provider-write authorization rechecked by the worker, and connection tests use the same budgets. PostgreSQL/API fixtures verify policy patch preservation and mandatory rate floors. Wave B exposes dataset operations and measured cache/provider state. Historical hit percentages are not collected; persistent credential-scoped authentication suspension and authorized connection-test recovery are now implemented; budgets and backoff remain authoritative. Dataset configuration, version/update status, check/import/retry/remove task APIs and local/cache/remote provider policies are implemented in the backend; see [dataset setup](METADATA-DATASETS.md). See [provider infrastructure evidence](METADATA-PROVIDERS.md#shared-infrastructure-validation).

**Acceptance:** Provider outages and dataset updates are observable and safe.

**Wave B functional evidence (2026-12-07):** [Owning code, validation, supported subject families and remaining acceptance](ADMINISTRATION.md#wave-b-functional-implementation). Closure covers existing implemented capabilities. Physical writing remains Books EPUB/sidecar only; no external ratings aggregation service or additional provider/dataset adapters is implied. Preview has separate stored-evidence and explicitly authorized provider-comparison actions. Broader compatibility, platform, performance and release acceptance remain open.


## Shared task administration - 2026-12-07

[Implementation and validation](TASK-SCHEDULING-IMPLEMENTATION.md) replace Schedules, History and Logs placeholders. Checked controls apply to supported handlers; stage details use ingestion reports. [Administration Wave C](ADMINISTRATION-WAVE-C.md) now completes measured monitoring, page-scoped exception groups/eligible retries, bounded pagination/polling and severity/time/component operational event search. Durable attempts remain distinct from operational events; arbitrary process/host log files are not exposed. Large-library performance and exhaustive acceptance remain open. The [shared maintenance milestone](MAINTENANCE-IMPLEMENTATION.md) populates useful weekly categories; backup verification is explicitly unavailable until configured. Maintenance policies, backup destinations/limits/retention, integrity controls and durable grouped reports/exports now live in existing task/history views. Desktop/mobile acceptance covers these additions.

## ADMIN-13 — Operations and execution history

**Wave C evidence:** [Measured observations, pending/delivery distinction, page-scoped exception groups, eligible task retries, schedule/history drilldown and operational logs](ADMINISTRATION-WAVE-C.md). Supported operational pages render at most 50/100 server-paginated rows, so virtualization is not required for those page sizes. Large-library performance and exhaustive administration acceptance remain ADMIN-17/ING-23.

- [x] **ADMIN-13.01** Build Tasks & jobs active, queued and blocked views
- [x] **ADMIN-13.02** Show batch progress, throughput, queue age/depth and worker health
- [x] **ADMIN-13.03** Show resource limits, contention and blocked reasons
- [x] **ADMIN-13.04** Expose supported start/pause/resume/stop/restart/cancel/retry controls
- [x] **ADMIN-13.05** Explain safe boundaries and completed-work preservation
- [x] **ADMIN-13.06** Wait for backend acknowledgement before reporting success
- [x] **ADMIN-13.07** Build execution history with task/job/attempt/stage drilldown
- [x] **ADMIN-13.08** Group exceptions and expose eligible bulk retry/review
- [x] **ADMIN-13.09** Support server pagination, bounded polling and virtualization
- [x] **ADMIN-13.10** Preserve filters and links to domain records
- [x] **ADMIN-13.11** Provide redacted diagnostic exports
- [x] **ADMIN-13.12** Avoid second job controller in Ingestion

**Acceptance:** Large imports can be monitored and controlled without losing completed work.

**ING-18 evidence (2026-12-06):** [Publication reporting](INGESTION-REPORTING.md) adds owned Activity / Ingest reports, replaceable server-paginated pages, reason groups, bounded acknowledgement/export, existing retry/reprocessing and authorized destination/companion controls. Stage 10 and Import policies expose snapshotted notification controls. Representative desktop/mobile acceptance covers these controls; Wave C adds general operations drilldown and schedule evidence; 200k-record performance and the full administration acceptance matrix remain open.

## ADMIN-14 — Schedules and logs

- [x] **ADMIN-14.01** Build registered schedule list and weekly calendar
- [x] **ADMIN-14.02** Expose cron/simple editor, timezone and next/last run
- [x] **ADMIN-14.03** Expose overlap, missed-run policy, enablement and run now
- [x] **ADMIN-14.04** Support maintenance presets and preview changes
- [x] **ADMIN-14.05** Display adaptive enrichment separately with no interval editor
- [x] **ADMIN-14.06** Build searchable structured logs with severity/time/component filters
- [x] **ADMIN-14.07** Correlate batch, item, stage, task, job and worker identifiers
- [x] **ADMIN-14.08** Provide bounded pagination, retention controls and redacted export
- [x] **ADMIN-14.09** Keep operational logs separate from durable history and audit log
- [x] **ADMIN-14.10** Verify schedule and log authorization

**Acceptance:** Recurring work and operational diagnostics are manageable and distinct from audit.

## ADMIN-15 — Plugins and integrations

**Wave C evidence:** [Bundled inventory/discovery, live disablement, mandatory-gate protection, impact previews, implementation provenance and personal account boundaries](ADMINISTRATION-WAVE-C.md). Closure applies to implemented bundled capabilities, existing declarative themes and registered account operations. Upgrade/removal remain application-deployment operations; external executable installation, new integrations and automatic account synchronization are excluded. Explicit-reference previews identify possible default-route module effects without claiming an exhaustive routing simulation.

- [x] **ADMIN-15.01** Build Plugins Installed view including bundled capabilities
- [x] **ADMIN-15.02** Build Discovery view with curated/informational V1 catalog
- [x] **ADMIN-15.03** Show origin, version, compatibility, permissions and availability
- [x] **ADMIN-15.04** Show capabilities, dependent profiles, tasks and schedules
- [x] **ADMIN-15.05** Link capability-specific settings to authoritative pages
- [x] **ADMIN-15.06** Preview disable/upgrade/removal effects without deleting user media
- [x] **ADMIN-15.07** Prevent arbitrary external executable installation in V1
- [x] **ADMIN-15.08** Build instance Integrations availability and permitted scope controls
- [x] **ADMIN-15.09** Support instance credentials only where required
- [x] **ADMIN-15.10** Coordinate user-profile account connection, preferences and revocation UI
- [x] **ADMIN-15.11** Separate personal account secrets from provider lookup credentials
- [x] **ADMIN-15.12** Show unsupported/planned integrations honestly
- [x] **ADMIN-15.13** Verify Hardcover metadata and account integration remain separate

**Acceptance:** Capability lifecycle and personal account connectivity are clearly separated.

## ADMIN-16 — Access, audit and update

**Wave D evidence:** [Account lifecycle/privilege ceilings, effective-administrator safety, audit projection/retention and informational update checks](ADMINISTRATION-WAVE-D.md). Account deletion blocks retained/shared references; broader transfer/erasure policy is not invented. ADMIN-16.02 retains broader security acceptance beyond targeted changed endpoints.

- [x] **ADMIN-16.01** Migrate Users and Roles without changing permission semantics silently
- [ ] **ADMIN-16.02** Validate all privileged operations server-side
- [x] **ADMIN-16.03** Confirm destructive account actions and preserve required admin access
- [x] **ADMIN-16.04** Retain Audit log with actor, action, target, timestamp and outcome
- [x] **ADMIN-16.05** Provide audit filters, pagination and redacted export
- [x] **ADMIN-16.06** Keep audit retention independent of operational logs
- [x] **ADMIN-16.07** Build Update page with installed version/build and last check
- [x] **ADMIN-16.08** Implement bounded GitHub release check and safe changelog rendering
- [x] **ADMIN-16.09** Handle offline, private repository, no release and unknown states
- [x] **ADMIN-16.10** Compare release versions correctly and link upgrade instructions
- [x] **ADMIN-16.11** Evaluate optional stable/prerelease channels and scheduled checks
- [x] **ADMIN-16.12** Prevent automatic container replacement, shell execution and Docker socket access

**Acceptance:** Existing access controls survive and release checking is informational only.

## ADMIN-17 — Security, performance and release acceptance

**Wave D disposition:** [Individual IDs and actual evidence](ADMINISTRATION-WAVE-D.md#requirement-by-requirement-disposition). Earlier A–C targeted evidence is reused. Unchecked requirements retain broader route/action, accessibility/platform or performance acceptance; the 200k workload was not executed.

- [ ] **ADMIN-17.01** Test all 35 primary routes and two intentional placeholders
- [x] **ADMIN-17.02** Test settings migration against populated database and reload
- [ ] **ADMIN-17.03** Test direct API authorization, role changes and secret redaction
- [x] **ADMIN-17.04** Test concurrent edits, invalid configuration and unsaved navigation
- [x] **ADMIN-17.05** Test managed EPUB, PDF, CBZ and external Arr policy previews
- [x] **ADMIN-17.06** Test hook ordering, incompatible processors and mandatory gates
- [x] **ADMIN-17.07** Test consensus, weights, aliases and protected metadata preview
- [x] **ADMIN-17.08** Test dataset activation failure and provider outage display
- [ ] **ADMIN-17.09** Test task pause/resume/retry and interrupted execution recovery
- [ ] **ADMIN-17.10** Test 200k-record batch monitoring without unbounded fetching/rendering
- [x] **ADMIN-17.11** Test schedule timezone/cron validation and fixed adaptive interval
- [x] **ADMIN-17.12** Test plugin disablement and user integration credential isolation
- [x] **ADMIN-17.13** Test release check offline/private/no-release behavior
- [ ] **ADMIN-17.14** Capture desktop/mobile light/dark visual regressions using shared UI baseline
- [ ] **ADMIN-17.15** Test keyboard navigation, focus, localization and responsive forms
- [x] **ADMIN-17.16** Link ING-20 and TASK-06/07 evidence rather than duplicate backend tests
- [x] **ADMIN-17.17** Reconcile master todo, V1 scope and companion specification references
- [x] **ADMIN-17.18** Record remaining unsupported features and V2 deferrals

**Acceptance:** All applicable UI and domain acceptance gates pass with evidence.

## Explicit deferrals

- Dashboard analytics and expanded Status visualization (placeholders remain).
- Future setup wizard; shared preset and validation APIs are V1 foundations.
- Arbitrary external executable plugin installation and full marketplace (V2).
- Automatic application/container upgrades; Update remains informational.
- Unsupported social or club integrations; verify scope individually.

## Completion

- [x] Link this backlog and ADMINISTRATION.md from master todo.
- [x] Record repository audit evidence and verified existing implementations.
- [x] Reconcile companion references and known TASK-04.10 ING-12/ING-13 correction.
- [ ] Complete applicable V1 acceptance gates and document deferred work.

## Maintenance administration evidence - 2026-12-07

[Shared maintenance](MAINTENANCE-IMPLEMENTATION.md) adds scoped operational configuration and reports to Tasks & jobs, Schedules and Execution history. Backup creation and verification are distinct and there is no automatic restore control. Recipient IDs use the existing administration form patterns; full dataset settings UI, monitoring dashboards, generalized log search and the comprehensive administration backlog remain open. [Restore and operator responsibilities](DATABASE-BACKUPS.md).

### Wave B nonblocking UI follow-ups (2026-12-08)

The milestone review adds a visible, keyboard-native Edit action to each source-order row, explicit field-rule discovery text, catalog-backed English module labels and a field-weight action that restores inheritance. These are bounded corrections to the existing UI.

- [ ] Add more concise inline explanations for fields with no applicable implemented providers, particularly descriptor-only Video coverage.
- [ ] Consider a compact effective-rule summary and more descriptive section-specific save feedback after ordinary use; retain the current shared controls and API ownership.
- [ ] Extend exhaustive assistive-technology and full locale/platform acceptance beyond the representative browser checks. Actual translated content remains external translation work.

These are nonblocking refinements, not authorization for a redesign or Wave C. The unresolved music-import and Windows backup cases remain in `todo_ingestion.md` and `todo_tasks.md` respectively, with baseline evidence; neither is marked resolved.


## Consolidated functional reconciliation — 2026-12-09

All 35 destinations and both intentional placeholders retain the Wave D disposition. The Music indexed-intake failure is corrected in its owning service; Metadata Providers now explains persistent authentication suspension and existing connection-test recovery. Datasets continues to show existing lifecycle/task evidence, now with bounded interrupted-download continuation (ADMIN-12.04). No second settings store, scheduler or administration redesign was introduced.

ADMIN-13.03/17.09 retain broader resource/interruption acceptance; ADMIN-13.09/17.10 retain large-library monitoring acceptance. ADMIN-16.02/17.03 retain exhaustive security acceptance. ADMIN-17.14/15 retain assistive-technology, visual/platform and external translation acceptance. Dashboard/Status, optional processor licensing, executable plugin deferral and automatic-upgrade boundaries are unchanged. See the owning [ingestion disposition](todo_ingestion.md#consolidated-functional-disposition--2026-12-09), [task disposition](todo_tasks.md#consolidated-functional-disposition--2026-12-09) and [actual validation evidence](INGESTION-CROSS-MODULE.md#consolidated-functional-closure--2026-12-09).
