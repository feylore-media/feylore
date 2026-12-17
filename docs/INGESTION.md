# Feylore — Ingestion architecture

**Status:** V1 target architecture. [Wave 0 findings](todo_ingestion.md#repository-audit) establish the implementation baseline.
**Implementation backlog:** [todo_ingestion.md](todo_ingestion.md)  
**Related backlog:** [todo_tasks.md](todo_tasks.md)

## 1. Purpose and scope

Ingestion turns incoming media into usable, correctly identified, safely stored library representations. It is a durable, asynchronous, plugin-native pipeline designed for both a single browser upload and migrations of hundreds of thousands of files. Imports may run for hours or days; usable media must become available throughout the import, not only at its conclusion.

This document defines required behavior, not a claim that the current repository implements it. MUST denotes a required invariant; SHOULD denotes a preferred default or implementation approach. Existing services and schemas must be audited and reused before introducing replacements.

## Quick Import and user activity

Add Media separates browser upload from physical-copy registration in tabs; the existing physical registration form is embedded in its tab and reuses its current registration services. The Scan code tab is withheld until its registration and identification flow is functional. Upload infers each file's authorized logical destination when unambiguous and asks for a choice otherwise; physical paths are never destination choices. A compact processing selector defaults to Quick Import and may offer only enabled, authorized profiles compatible with every selected file and destination. The server revalidates the selected profile at submission and snapshots its version with intake. Arbitrary client policy overrides remain unsupported.

Quick Import remains the fixed server-enforced browser-upload policy: mandatory safety, duplicate detection, registration and publication execute through the shared pipeline, while optional enhancements are skipped and are not enqueued after publication. A deliberately selected compatible profile uses the existing profile resolver and stage pipeline. Preset selection does not create a separate upload, policy or configuration system. Uploads continue through the existing manifest, execution stages, storage routing, policy resolution and publication flow.

The browser upload API advertises its supported contract version through upload limits. The current client requires version 2 before sending selected destinations or presets; the server rejects unsupported contract headers. Version 2 sends a bounded manifest as the first multipart field, with a stable per-file identity, filename, authorized logical library and optional declared group member name. The server validates all destinations, group roles, write permissions and exact preset revisions before staging. Its durable receipt reports acceptance or rejection per file and returns the destination and policy revision actually accepted. A retry with the same upload and file identity is idempotent; a changed file, destination or policy conflicts rather than silently changing the accepted intake. Legacy version 1 remains supported for compatibility and applies Quick Import when no existing profile is explicitly selected.

Group uploads resolve their owned group and destination before fallback. A grouped file must match one declared member exactly (or provide its declared member name); duplicate basenames without a declared path are ambiguous and are rejected before intake. Primary formats remain checked against the target media module, while transport archives and declared companions follow their existing role-specific validation. Destination discovery and acceptance both require managed storage with processing and write operations enabled; workers repeat authorization at execution time.

Each accepted file is durable independently of the Add Media dialog. Publication is independent per ready file and is not held by another file in the batch. Optional metadata and artwork failures do not revoke otherwise valid media. A policy-disabled stage is recorded as skipped, separately from failed, deferred and pending work; skipped enhancements are not scheduled after publication.

Import Activity is the user-facing view of existing ingestion evidence. Callers with `ingest.read` can view system-wide activity; administrative diagnostics remain administrator-only. Recovery controls are exposed for an item's owner or an administrator only when the server reports that action as available. Execution state, issue resolution, media availability and playback compatibility are distinct fields. Cancellation never removes published media or unrelated library content.

V1 targets supported formats across enabled media modules, including books, audiobooks, music, movies and television. Other modules participate through registered capabilities. See the [V1 scope](V1-SCOPE.md#ingestion-across-enabled-media-modules) and [audited module and format matrix](todo_ingestion.md#module-and-format-matrix). Reader and player support have separate acceptance criteria.

### Ownership of related specifications

| Document | Authority |
|---|---|
| INGESTION.md | Intake, orchestration, processing policies, stage boundaries, publication and reporting |
| METADATA.md | Provider contracts, identity candidates, reconciliation, aliases, cache, datasets and enrichment |
| STORAGE.md | Mount permissions, naming, transfer, verification, retention and external ownership |
| TASKS_AND_JOBS.md | Task registry, pg-boss, scheduling, workers, leases, resource limits and logs |
| PLUGINS.md | Capability registration, compatibility, configuration, permissions and extension lifecycle |

The companion specifications own their respective contracts. Implementation requirements live in the TODO backlogs.

## 2. Architectural principles

- Fixed ten logical stages in V1; independently selectable operations within each stage.
- Built-in processors and bundled integrations use the same versioned capability contracts. The orchestrator does not depend directly on a particular converter or metadata library.
- Every stage is conditional where safe. A policy skip is not a failure. Mandatory permission, integrity and publication checks cannot be disabled by a processor.
- File-type-first profiles determine behavior; mounts determine what is permitted. Existing module, naming, alias and identity services remain authoritative.
- Application records own durable ingestion state; pg-boss owns execution delivery, not library truth.
- Local metadata and cached responses precede remote calls. External service budgets apply across the instance, not per batch.
- Publish usable items incrementally. Optional deferred work must not hold an entire batch open.
- Never destroy the only valid copy, silently overwrite unrelated content, or mutate externally owned files without explicit permission.
- Expose meaningful behavioral and resource controls; keep transaction sizes, polling intervals and similar implementation mechanics internal.

## 3. System boundaries and flow

```mermaid
flowchart TD
  A[Browser upload] --> S[Staging intake]
  B[Watched ingestion mount] --> S
  S --> O[Durable ingestion orchestrator]
  E[External managed mount] --> X[In-place synchronization]
  X --> O
  O --> P[Registered stage processors]
  P --> O
  O --> D[Managed destination or external reference]
  D --> L[Canonical library publication]
  L --> I[Search and library events]
  L --> Q[Deferred enrichment or enhancement]
  O --> R[Batch report and review]
  J[Shared task and job platform] --> O
  J --> Q
```

Ordinary library scans index or reconcile existing media in place. They MUST NOT create managed ingestion items merely because a file was discovered. Explicit external synchronization can reuse the applicable processor contracts and track its own operation without turning a scan into a destructive import. A deliberate import or reprocessing request may create durable processing records linked to existing library identity.

## 4. Intake and batch semantics

Browser uploads have a configurable soft count limit of 10 files by default, enforced consistently by UI and server with actionable feedback. Authorized configuration may raise the limit. This is not a global batch-size or queue limit. Watched mounts, library scans and administrative reprocessing are not subject to the browser count limit. All routes still obey storage quotas, authorization and resource limits.

Uploads stream into staging rather than buffering whole files in memory. Watched intake uses stability detection, filesystem events and periodic reconciliation (including startup). Incomplete copies are not eligible for processing. Overlapping mounts and repeated events must not create duplicate items. Unchanged failed files must not be rediscovered in an endless loop.

A batch is a logical tracking, policy and reporting boundary, not a single transaction or job. Watched arrivals may be grouped using bounded discovery windows; continuous arrivals must not indefinitely delay settlement. Group related inputs when a representation requires multiple files: albums, multipart audiobooks, multipart video and book/audio companions. Grouping must not accidentally merge unrelated editions or works. Incomplete required groups wait or enter review; independent usable representations can proceed.

A batch records its initiator or configured owner, intake route, scope, effective policy references, discovery state and counts. Large batches are paginated and processed in bounded chunks. Closing discovery does not mean processing has finished.

## 5. Processing profiles and effective policy

Profiles are named, versioned, reusable import policies, primarily targeting actual file types and optionally module and mount. An EPUB, PDF and CBZ can use distinct processing behavior while belonging to the same module. Profiles can be cloned, imported, exported and previewed; exports exclude credentials and secrets.

A profile specifies applicable formats, stage enablement, operation implementations and ordered hooks, metadata provider selection and reconciliation strategy, conversion target, enhancement options, hashing and duplicate policy, original retention, naming pattern reference, destination routing, failure handling and notification policy.

### Resolution

Use instance defaults, module defaults, matching file-type profile, mount assignment or permitted override, and authorized import override to form one effective policy. Multiple matching profiles use explicit deterministic priority; ambiguous equal-priority matches must be rejected or resolved explicitly rather than depend on registration order. Actual classification confirms the final route after provisional intake selection. Record the effective policy and implementation versions before executing dependent operations.

Mount ownership and permissions, authorization, mandatory safety checks, provider budgets and live resource ceilings constrain all layers. A profile or batch override cannot grant permissions that a mount denies. Changes to ordinary policy do not silently alter an in-flight item; an explicit reprocessing action can adopt a new version. Revoked permissions and safety restrictions apply immediately at the next safe operation boundary.

Example profiles (illustrative, not required built-in names):

| Profile | Processing | Destination |
|---|---|---|
| Standard EPUB | Extract, identify, enrich, normalize to EPUB 3.3 if needed, optional overlays | Books mount using existing naming pattern |
| PDF publication | Extract and enrich, preserve format | Books or reference mount |
| Comics | Comic metadata extraction, preserve supported archive format | Comics destination within applicable module |
| Lossless music | Group album, resolve shared metadata, preserve audio format | Music mount |
| External books | In-place extract and enrich, optional no-hash policy, no source mutation | Existing external reference |
| Bulk offline | Embedded, local and cached metadata; defer permitted remote work | Module-specific managed destination |

Dry run shows effective policy, selected implementations, skips, expected outputs, destination, collisions, retention and remote lookup eligibility. It must not mutate media, publish records or consume remote provider budgets merely to preview a plan. Unknown metadata-dependent paths are labeled provisional.

## 6. Plugin-native processing

A stage is an orchestration boundary, not a monolithic processor. Each operation has a capability contract; multiple operations may coexist in one stage. Built-in processors are self-contained where practical, owning dependencies, configuration, implementation and tests. Bundled external library adapters follow the same registry. One integration may register several independent capabilities (for example conversion and alignment).

For each operation and route, the administrator selects one primary implementation or replacement, plus zero or more ordered before and after hooks. The UI labels positions clearly. Hooks declare supported positions; ordering is explicit and validated against input/output dependencies, compatibility and permissions. Reject missing dependencies, cycles and incompatible selections before execution. Hooks do not replace mandatory core gates.

```text
Core preconditions
  -> ordered Before hooks
  -> selected Primary / Replacement implementation
  -> ordered After hooks
  -> core output validation and durable checkpoint
```

A processor receives a bounded execution context and typed input artifacts, not unrestricted ownership of the canonical library. It returns typed results, artifacts, diagnostics and progress. The orchestrator validates results and owns state transitions. Processors must not call another processor's private implementation or independently retire source files.

Required capability declarations include stable ID and version, contract version, supported stages/positions, modules/formats, required and produced artifacts, configuration schema/defaults, resource class, permissions, source mutation behavior, cancellation/retry/checkpoint support and compatibility constraints. Record actual implementation and configuration provenance for each attempt, redacting secrets.

The contract shape is conceptual; language-specific types and package layout belong to implementation and PLUGINS.md. V1 supports internal registered processors and bundled adapters. Arbitrary third-party executable installation and distribution are V2/future, not a prerequisite for plugin-native V1.

## 7. Fixed pipeline stages

Stages are ordered logically, but separate items can occupy different stages concurrently. Optional operations may be deferred; their later execution is a linked task, not a second import. Mandatory prerequisites must be satisfied before a dependent operation executes. Every stage records completed, skipped, deferred, retryable failure or terminal/review outcome with a reason.

| # | Stage | Inputs | Outputs / exit condition |
|---|---|---|---|
| 01 | Discovery & intake | Incoming source | Durable item/group, source and provisional policy |
| 02 | Validation & classification | Stable input | Validated format, module, final route |
| 03 | Extraction | Validated media | Embedded metadata, identifiers, technical/artwork artifacts |
| 04 | Identification & matching | Extracted evidence | Candidate canonical identity and duplicate decision |
| 05 | Metadata enrichment | Identity and candidates | Reconciled metadata, provenance, completeness decision |
| 06 | Conversion & normalization | Source representation | Validated target representation or preserved original |
| 07 | Enhancement | Usable representation and companions | Validated derivatives or deferred work |
| 08 | Organization | Identity, policy, representation | Destination and naming plan |
| 09 | Storage & verification | Transfer plan and artifacts | Verified durable media or permitted external reference |
| 10 | Library publication & reporting | Verified representation and metadata | Canonical registration, indexing events, outcome and summary |

### 01 — Discovery and intake

Registered source adapters discover or accept inputs. Core validates accessibility and stability, captures mount ownership, associates a batch and creates or reuses durable item/group identity. Rejected intake is reported without deleting the source. The output is a source reference and provisional processing plan, not a canonical library record.

### 02 — Validation and classification

Inspect actual signatures and container structure rather than trust extensions alone. Determine module and representation, confirm applicable profile, reject unsafe paths and symlink escapes, and bound archive expansion, file size and extraction. Ambiguous classification enters review; known unsupported formats receive an explicit unsupported outcome. No unsafe input proceeds simply because a plugin accepts it.

### 03 — Extraction

Registered format-specific extractors produce raw embedded metadata, identifiers, technical properties and applicable artwork. Extraction is independently testable, bounded in temporary storage and non-destructive by default. Preserve raw values and source provenance. Distinguish absent fields from an extractor failure. Group-level extraction can share album or audiobook evidence.

### 04 — Identification and matching

Resolve Work/Edition/Item or the equivalent module identity using validated identifiers, normalized candidates and existing canonical records. Distinguish exact content duplicates from probable identity matches and separate representations. Do not merge incompatible editions. Hash policy is full, on-demand or disabled; disabled hashes remain null. Path, size, modification time and external identifiers may assist matching but do not establish exact content equivalence. Apply configured duplicate policy or request review. Preserve existing user history when reassociating records.

### 05 — Metadata enrichment

Collect applicable enabled independent parser/provider candidates within policy and budgets. Normalize aliases before reconciliation. Select equal-vote consensus or existing provider-weighted strategy. Seven of twelve independent providers agreeing on a title wins under consensus; weighted mode uses configured weights. Missing/unavailable results abstain; a valid single source can be accepted. Ties prefer compatible existing metadata, then configured provider priority. Unresolved identity conflicts require review. Cache, dump and API from one upstream source do not count as three votes.

Explicit user edits are authoritative, not another ordinary vote. Protect individual fields and recheck protection at commit time. Retain selected and conflicting candidates with provenance. Canonical language and genre aliases are reused (e.g. en, eng and English resolve together). Aggregate canonical genres; do not invent unknown genres to fill blanks. Module-specific identity completeness determines whether publication is safe. Optional blank fields alone are not failures.

Database enrichment and physical file writeback are separate policies. Bypassing remote enrichment or writeback does not bypass identity checks or alias normalization. Physical writeback requires explicit storage permission and must operate on a safe artifact, never implicitly mutate a shared hardlink.

### 06 — Conversion and normalization

Select a registered converter by input format and target representation. EPUB 3.3 is the target for the configured book normalization operation; compliant inputs may skip conversion. Storyteller is the intended default adapter only after verifying its actual integration interface, licensing, supported formats, conformance and operational behavior. The orchestrator requests a target representation, not a particular library. Validate generated EPUB using suitable conformance checks; never replace a valid source with invalid output. Preserve original on failure and apply configured fallback or review policy. Track derived artifact lineage and implementation version. Advanced Calibre-like TOC stripping and regeneration are V2.

### 07 — Enhancement

Register separate enhancement capabilities, including EPUB Media Overlays in V1, applicable artwork and chapters. Evaluate Storyteller alignment independently of conversion. Heavy jobs have independent concurrency and resource limits; low-resource hosts may disable or defer them. Validate artifacts before attachment. If policy permits and the base representation is usable, proceed to publication while optional enhancement remains pending. A failed optional operation is distinguishable from an intentional defer or skip.

### 08 — Organization

Resolve the destination using explicit routing rules, profile override and module default. Reference existing naming patterns rather than define a new syntax. Sanitize names, enforce allowed roots and detect collisions. Never silently overwrite unrelated media. No eligible destination means hold in staging for attention. External in-place routes normally skip renaming and transfer planning except for managed derivatives.

### 09 — Storage and verification

Enforce mount permissions and ownership. Managed intake normally transfers media from staging to the selected module mount. Support copy, move, reference and opt-in hardlink where appropriate. Hardlinks are off by default and enabled per mount; detach shared content before authorized mutation. Verify the durable destination using evidence appropriate to policy, without persisting a content hash when disabled. Record transfer intent and verification checkpoint. Source retirement is not allowed until durable registration succeeds in stage 10. See section 10 for the cross-stage commit protocol.

### 10 — Library publication and reporting

Register canonical identity and verified representations transactionally and idempotently. Publish ready items/groups in bounded internally tuned batches, with prompt interactive publication. Do not wait for unrelated slow items or deferred enrichment. Emit normal library and search indexing events through durable delivery/reconciliation. Finalize outcome and authorize source retirement only after successful registration. Settle batch reports after discovery closes and all initial items reach a settled outcome; deferred maintenance does not block reporting. Report exceptions rather than individual successes.

## 8. Provider protection and deferred enrichment

METADATA.md owns the detailed provider architecture. Ingestion requires a persistent instance-wide provider-specific raw response cache, normalized lookup keys, request coalescing, distinct positive/negative/transient failure handling and provider-aware expiration. Local datasets, cache and embedded metadata must be usable without remote calls. Local and cached evidence is reconciled by upstream identity, not transport. Reuse logical work, album and artist lookups across representations.

Per-module bulk thresholds control remote lookup eligibility across intake routes. Policies include embedded-only, local/cache/embedded-only, deferred remote and explicit approval. Small repeated batches must not evade instance-wide limits. All remote calls share provider rate, concurrency and daily budgets, honor provider terms and Retry-After, and use provider-wide circuit breakers. Repeated failures suspend that provider across workers; limited recovery probes determine when it can resume. Authentication failures require administrative attention. A failed lookup must not trigger immediate retries for every subsequent file.

Local dataset management supports downloading the latest official asset through the provider UI, registered mirrors, administrator-defined mirrors and local archives. Initial adapters are Open Library and MusicBrainz, subject to format and licensing review. Downloads are resumable where supported, checked for space and verified against available checksums. Index in isolated staging and atomically activate a validated version; retain the working version on failure. Manual, notification-only and automatic update modes are supported. Dataset indexing and download work use the shared task platform. URL and archive safety checks are mandatory.

### Deferred enrichment contract

Usable media may be published with **Marked for enrichment** status. Enrichment is independent of ingestion outcome. Queue logical metadata subjects rather than one request per file wherever possible. The scheduler runs small internally bounded batches, selecting oldest eligible work with module fairness. It persists the next execution time, prevents overlapping cycles and chooses a fresh nonconfigurable random delay of 31–150 minutes after each cycle. Missed cycles are not replayed after downtime. Enable, disable, pause and authorized manual requests are supported, but never bypass provider budgets. Newly activated datasets can trigger eligible local-only work without waiting for remote scheduling.

Each cycle rechecks existing metadata, local datasets and cache before remote requests, reconciles results, protects user fields and updates affected library records and indexes. Transient failures are retried later (including an eligible end-of-import opportunity), not immediately. Repeated failures eventually become unresolved with a reason and manual retry path. A successful lookup yielding no additional data is complete if identity is sufficient; missing required identity is reviewable, while optional blank fields alone do not block. Disabled or intentionally deferred enrichment is not an ingestion failure. No per-cycle notifications; aggregate persistent exceptions.

## 9. Durable state and execution

Reuse `ingest_items` as the authoritative ingestion item model, subject to schema audit. Conceptual entities below are not mandatory new table names.

| Entity | Responsibility |
|---|---|
| Batch | Intake scope, owner, discovery closure, aggregate outcome and report |
| Item/group | Stable processing identity, source, route, policy snapshot and canonical record links |
| Stage attempt | Operation, processor/version, inputs, outputs, timestamps, diagnostics and checkpoint |
| Artifact | Source/derived/temp reference, lineage, validation and lifecycle state |
| Transfer intent | Source/destination, verification, commit and retirement state |
| Profile | Versioned processing policy and routing conditions |
| Enrichment subject | Independent pending metadata work and retry eligibility |

Separate execution lifecycle (queued, running, paused, waiting/retry, settled) from final ingestion outcome, publication availability and enrichment state. Stage attempts are appendable history; retry the same durable item, not a new item for each job. An item may be published while enhancement or enrichment remains pending. Group state must reflect required members without concealing individual failures.

pg-boss executes bounded jobs through the shared task registry. A task is a user-visible operation; jobs are executable units; workers execute them. Durable application records remain authoritative after queue retention or worker restart. Use idempotency keys, execution leases and safe checkpoint recovery; assume delivery may repeat. Persist state transitions and downstream dispatch intent durably or reconcile missing dispatches. Do not hold a database transaction across network calls or conversion.

Interactive work has priority without starving bulk. Global and per-processor resource limits cover concurrency, CPU/memory classes, temporary space, minimum free disk and provider budgets. Heavy enhancement must not consume all light-processing capacity. Pausing ingestion stops new ingestion work at safe boundaries without pausing unrelated maintenance. Graceful stop, resume, cancel remaining, restart and retry use shared task controls. Cancellation preserves already published media and valid sources.

## 10. Cross-stage storage commit and recovery

Filesystem operations and database transactions are not assumed atomic together. Use a recoverable protocol:

1. Persist transfer intent and reserve a collision-safe destination.
2. Copy or produce the representation at a temporary destination; verify against the expected artifact and policy. For references, validate accessibility and ownership instead.
3. Finalize the verified destination without overwriting unrelated content; persist the checkpoint.
4. Commit canonical registration and durable publication/indexing intent in the database.
5. Retire the source only if policy permits and registration is durable; record completion or a recoverable cleanup exception.

A move may be optimized only if it preserves equivalent safety. Original retention supports preserve, archive, delete after verification/registration, and time-limited retention. Failed sources stay in staging by default; quarantine is optional and permission-bound. Disk exhaustion, cancellation or interruption must preserve the only valid copy. On restart, reconcile transfer intents, actual paths and canonical records before retrying or deleting artifacts. Never clean an artifact merely because its job disappeared. If source identity changed since verification, revalidate rather than retire the new content.

## 11. External management and partial pipelines

Mounts explicitly marked externally managed (e.g. Chaptarr or other arr applications) can be indexed and enriched in place. Default source mutation, conversion, renaming and moving off; hashing is independently configurable and may be disabled. Hardlinks remain off unless enabled per mount. Derivatives default to Feylore-managed storage. External ownership is not overridden by an import profile.

Detect changed, moved and missing files through reconciliation. Attempt reassociation using available identity evidence without claiming exact duplicates when hashing is disabled. Preserve user history and mark unavailable by default; removal policy is configurable. Avoid watcher feedback loops and duplicate registrations. External synchronization does not imply a direct integration with an arr API.

## 12. Publication outcomes and reporting

| Outcome | Meaning |
|---|---|
| Completed | Required work succeeded; intentional skips/defer are allowed |
| Partial | Usable media published, but requested processing failed or remains unresolved |
| Needs attention | Human decision required to resolve identity, route, conflict or other blocker |
| Failed | Required processing could not complete |
| Duplicate | Existing media matched and configured duplicate policy applied |
| Unsupported | No supported processing route |
| Cancelled | Remaining work intentionally stopped; published media retained |

Publication availability and enrichment status are independent of these outcomes. Enrichment states include not required, marked for enrichment, enriching, enriched, failed/unresolved and disabled. A deferred operation alone is not partial failure. Reports distinguish planned skips, deferred work, actual failures and review cases.

Notify the initiator and configured recipients once per settled batch, with counts and exception-focused detail. Group failures by stage, provider and cause, including affected item counts and actionable diagnostics. Systemic failures may notify before settlement. Successful individual files do not generate notifications. Reports remain accessible after notification dismissal and support CSV/JSON export with authorization and redaction. Bulk actions include retry, correct metadata, accept partial, dismiss and export. Dismissal is not deletion of media or history.

## 13. Administration and configuration

The ingestion overview exposes module/file-type routing, effective profiles and selected capabilities. Each of the ten stages has its own page, including mandatory core operations, supported inputs, skip/defer conditions, primary/replacement selector, ordered before/after hooks, processor-specific settings and validation errors. Provider credentials and budgets remain in Metadata; mount permissions and naming in Storage; installation and capabilities in Plugins; execution controls in Tasks & Jobs. Reference shared settings rather than duplicate them.

Activity provides batch and item progress, stage drilldown, queue age, outcomes and links to task history. Large lists use server pagination and virtualization. Library detail pages and filters expose Marked for enrichment without cluttering every grid card. Administrative diagnostics expose provider health, cache hits, dataset versions, worker state, temporary disk, throughput, retry counts and duration. Operational logs, durable ingestion history and security audit records have distinct purposes and retention; redact secrets and restrict access.

Versioned presets and configuration validation are V1 foundations. Balanced, low-resource, high-performance, external-management, large-migration and offline-first presets are illustrative starting points, composable where practical. The future setup wizard uses the same configuration APIs and presets; it does not own separate settings. Administrators configure behavior and resource consumption, not transaction sizes, heartbeat frequency, polling or enrichment jitter.

## 14. Reprocessing and failure recovery

Targeted reprocessing computes dependency closure: reuse valid upstream artifacts, invalidate stale dependent outputs and rerun only affected operations. Metadata-only refresh and alias-only renormalization do not require reconversion or remote calls when unnecessary. Retrying enhancement does not repeat successful conversion. Explicit reprocessing records the selected policy version; current permissions and protected fields always apply. Replacement representations are validated and committed before retiring old ones. Reprocessing published media preserves its identity and user history.

Retry eligibility is classified by cause: transient infrastructure/provider failure, missing prerequisite, invalid source, configuration error or human review. Backoff and provider-wide suspension prevent retry storms. A failed plugin may retry, use an explicitly configured compatible fallback or enter review; it cannot silently bypass mandatory gates. Unresolved diagnostics survive routine history cleanup according to retention policy.

## 15. Security and correctness invariants

Validate paths, archive expansion, file signatures, symlink boundaries and destination ownership. Treat file contents and metadata as untrusted. Enforce authorization for intake, review, configuration and exports. Processor capabilities cannot expand mount permissions. Restrict network access and validate dataset URLs and redirects against SSRF. Never expose provider secrets in logs, exports or configuration snapshots. Apply quotas and bounded extraction. Preserve canonical user edits and prevent concurrent writes from losing field protection. Do not claim exact content equality from weak identity evidence. No source deletion before durable verified registration.

## 16. Acceptance and release gates

The detailed requirements and section acceptance criteria are in todo_ingestion.md; shared execution requirements are in todo_tasks.md. V1 acceptance includes:

| Scenario | Required evidence |
|---|---|
| Browser upload | Default 10-file limit, authorized override, clear feedback |
| Mixed formats | 1,000 mixed files route correctly; unsupported/ambiguous items are explicit |
| Bulk books/video | 50,000 books and 1,000 movies; early publication during ongoing import |
| Music and migration | 100,000 tracks and 200,000-file migration; grouped lookup reuse and bounded memory |
| Provider outage | Shared breaker, budgets, deferred retry and no request storm |
| Metadata correctness | Consensus/weighted results, aliases, provenance, concurrent user edits |
| Processor substitution | Swap converter without orchestrator changes; validate hook order and dependencies |
| Storage safety | Read-only/external mounts, hardlink safety, collisions, full disk and interrupted transfer |
| Recovery | Worker/server restart, idempotent publication and targeted retries |
| Dataset update | Failed update preserves working dataset; local-only processing succeeds |
| Low-resource host | Heavy jobs limited; UI and ordinary library operations remain responsive |
| Reporting | Exception-focused batch summary, durable history and actionable review |

Use legal open datasets or synthetic fixtures and mock remote providers for stress tests. Measure time to first publication, throughput, memory, temporary disk, database growth, queue age, provider requests, cache hit rate and UI responsiveness. Establish reproducible performance thresholds after benchmarking representative hosts; do not invent a throughput SLA before testing. No data loss, duplicate publication or uncontrolled API traffic is acceptable.

## 17. Scope boundaries and implementation verification

V1 includes plugin-native internal processors, bundled adapters, file-type profiles, ordered hooks, EPUB 3.3 normalization target, EPUB Media Overlays, local datasets, deferred enrichment, external mount partial processing and shared task integration. Storyteller becomes default only for verified supported capabilities. Arbitrary external executable plugin loading, advanced TOC stripping/regeneration and the first-time setup wizard UI are deferred. Future judgment-assistance integrations are not part of this pipeline's V1 execution authority.

Wave 0 reconciled cross-module scope and traced the existing services. Remaining verification includes Storyteller interfaces and licensing, dataset formats/licensing, end-to-end format coverage and storage/index benchmarks. Exact schema names beyond known existing records, scheduler mechanics, batch sizes and preset values remain implementation decisions. Record evidence against stable ING/TASK requirements.

## Administration Wave A

[Administration implementation](ADMINISTRATION-WAVE-A.md) exposes existing ten-stage configuration and snapshots. Registered extraction/conversion selections and ordered supported hooks are snapshotted; mandatory core gates remain unreplaceable. Browser file-count policy persists separately and applies only to browser uploads. Equal-priority overlapping active profile routes are rejected.
