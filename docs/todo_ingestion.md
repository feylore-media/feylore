# Feylore — Ingestion implementation backlog

Companion: `todo_tasks.md`. Fixed ten logical stages; plugin-native processors; file-type profiles; early publication; exception-focused reporting. This backlog consolidates agreed design, not an audited repository inventory.

## Working rules

- All unchecked items require implementation or evidence of existing compliance; do not rebuild working services.
- Audit first, record code paths and tests, then close requirements individually. IDs are stable; cross-reference rather than duplicate work.
- V1 unless explicitly deferred. No destructive migration or source-file mutation without policy and verification.

## ING-00 — Audit and scope reconciliation

- [ ] **ING-00.01** Inventory existing ingestion, scan, storage, metadata, aliases, naming and job services
- [ ] **ING-00.02** Verify existing provider weights and user field protection
- [ ] **ING-00.03** Map Work/Edition/Item and other module identities to ingestion
- [ ] **ING-00.04** Reconcile older books-only automation scope with cross-module V1 plan
- [ ] **ING-00.05** Inventory supported formats and actual processors per module
- [ ] **ING-00.06** Record missing capabilities and migration risks
- [ ] **ING-00.07** Identify existing tests and reuse fixtures
- [ ] **ING-00.08** Link shared execution work to TASK-01 through TASK-07

**Acceptance:** Produce a code-path and test-evidence matrix; no existing feature is assumed absent.

## ING-01 — Durable state and migrations

- [ ] **ING-01.01** Reuse authoritative ingest_items; audit schema before adding tables
- [ ] **ING-01.02** Represent batches independently of items and jobs
- [ ] **ING-01.03** Persist stage attempts, processor versions, effective policy and outcome
- [ ] **ING-01.04** Track artifacts, source identity, destination and verification state
- [ ] **ING-01.05** Represent grouped inputs and relationships
- [ ] **ING-01.06** Persist checkpoints and retry eligibility
- [ ] **ING-01.07** Separate publication, ingestion and enrichment status
- [ ] **ING-01.08** Use nullable content hashes
- [ ] **ING-01.09** Add indexes for batch, state, eligibility and module queries
- [ ] **ING-01.10** Migrate existing records without losing history
- [ ] **ING-01.11** Define retention and access controls

**Acceptance:** Restart preserves item identity, completed stages and published records.

## ING-02 — Execution integration

- [ ] **ING-02.01** Use shared task registry and pg-boss execution from TASK-01–07
- [ ] **ING-02.02** Enqueue bounded units rather than one giant transaction
- [ ] **ING-02.03** Keep application state authoritative over queue history
- [ ] **ING-02.04** Implement idempotency keys and execution leases
- [ ] **ING-02.05** Support safe cancellation and checkpoint recovery
- [ ] **ING-02.06** Apply global and processor-specific resource limits
- [ ] **ING-02.07** Prioritize interactive work without starving bulk
- [ ] **ING-02.08** Avoid loading whole batches into memory
- [ ] **ING-02.09** Snapshot effective processing policy; enforce live safety limits

**Acceptance:** A worker crash does not duplicate library records or restart completed work.

## ING-03 — Intake and discovery

- [ ] **ING-03.01** Default browser upload soft limit to 10 files, administrator configurable
- [ ] **ING-03.02** Apply browser limit consistently in UI and server; provide clear feedback
- [ ] **ING-03.03** Do not apply browser count limit to watched mounts, scans or reprocessing
- [ ] **ING-03.04** Stream uploads to staging with quotas and authorization
- [ ] **ING-03.05** Detect stable files before processing
- [ ] **ING-03.06** Reconcile missed filesystem events on startup and periodically
- [ ] **ING-03.07** Prevent overlapping mount duplicate discovery
- [ ] **ING-03.08** Group arrivals into bounded logical batches
- [ ] **ING-03.09** Recognize multipart and companion files
- [ ] **ING-03.10** Keep ordinary library scans distinct from managed ingestion records
- [ ] **ING-03.11** Avoid repeated discovery of unchanged failed files

**Acceptance:** Browser and mount intake share processing contracts but retain distinct ownership and limits.

## ING-04 — Profiles and effective policies

- [ ] **ING-04.01** Create reusable named profiles primarily targeting file types
- [ ] **ING-04.02** Support module and mount routing conditions
- [ ] **ING-04.03** Resolve multiple matches by explicit deterministic priority
- [ ] **ING-04.04** Allow mount assignments and authorized import overrides
- [ ] **ING-04.05** Include stage enablement, implementations and hook ordering
- [ ] **ING-04.06** Include metadata strategy, providers and writeback
- [ ] **ING-04.07** Include conversion, enhancement, hashing and duplicate policy
- [ ] **ING-04.08** Include original retention, naming pattern and destination routing
- [ ] **ING-04.09** Include failure, review and notification policy
- [ ] **ING-04.10** Validate profile against mount permissions
- [ ] **ING-04.11** Persist effective policy snapshot
- [ ] **ING-04.12** Support clone, versioned import/export and preview

**Acceptance:** EPUB, PDF and comics can have different policies without changing code.

## ING-05 — Plugin-native architecture

- [ ] **ING-05.01** Define fixed ten-stage registry with typed versioned contracts
- [ ] **ING-05.02** Register built-in processors through same capability registry as adapters
- [ ] **ING-05.03** Keep processors self-contained with owned dependencies and tests
- [ ] **ING-05.04** Declare supported formats, modules, inputs, outputs and hook positions
- [ ] **ING-05.05** Declare resource requirements, permissions and cancellation behavior
- [ ] **ING-05.06** Support multiple ordered before and after hooks
- [ ] **ING-05.07** Allow one primary or replacement per operation and route
- [ ] **ING-05.08** Validate ordering, dependencies and incompatible capabilities
- [ ] **ING-05.09** Expose clear Before, Primary/Replacement and After tags
- [ ] **ING-05.10** Allow one plugin to register multiple independent capabilities
- [ ] **ING-05.11** Record implementation version and configuration provenance
- [ ] **ING-05.12** Keep orchestrator independent of converter/provider packages
- [ ] **ING-05.13** Enforce core permission, persistence, integrity and publication outside replaceable code
- [ ] **ING-05.14** Allow independent processor contract tests
- [ ] **ING-05.15** Defer arbitrary external executable loading to V2

**Acceptance:** Swap a converter using profile configuration without changing orchestrator code.

## ING-06 — Stage 01: Discovery and intake

- [ ] **ING-06.01** Register intake implementations for supported sources
- [ ] **ING-06.02** Create durable item or group records
- [ ] **ING-06.03** Capture source mount and ownership policy
- [ ] **ING-06.04** Validate source accessibility and stability
- [ ] **ING-06.05** Resolve initial profile and batch association
- [ ] **ING-06.06** Report intake rejection without deleting sources

**Acceptance:** Repeated discovery is idempotent and incomplete copies are not processed.

## ING-07 — Stage 02: Validation and classification

- [ ] **ING-07.01** Inspect actual file signatures and extension
- [ ] **ING-07.02** Reject unsafe paths, symlinks escaping allowed roots and unsafe archives
- [ ] **ING-07.03** Classify module and representation
- [ ] **ING-07.04** Identify unsupported or ambiguous formats
- [ ] **ING-07.05** Route unknown classification to review
- [ ] **ING-07.06** Apply format-specific size and safety limits
- [ ] **ING-07.07** Skip inapplicable stages explicitly

**Acceptance:** Mixed inputs route correctly; invalid files remain safely staged.

## ING-08 — Stage 03: Extraction

- [ ] **ING-08.01** Register format-specific extractors
- [ ] **ING-08.02** Extract embedded metadata and identifiers
- [ ] **ING-08.03** Extract technical properties and relevant artwork
- [ ] **ING-08.04** Support grouped album, audiobook and companion-file inputs
- [ ] **ING-08.05** Bound archive extraction and temporary storage
- [ ] **ING-08.06** Record raw values and provenance
- [ ] **ING-08.07** Distinguish missing metadata from extractor failure

**Acceptance:** Extraction can run independently and produces typed artifacts.

## ING-09 — Stage 04: Identification and matching

- [ ] **ING-09.01** Resolve work, edition and item or module-equivalent identity
- [ ] **ING-09.02** Use validated identifiers and normalized matching
- [ ] **ING-09.03** Distinguish exact duplicate from probable identity match
- [ ] **ING-09.04** Support full, on-demand and disabled hashing
- [ ] **ING-09.05** Use path, size, mtime and external IDs where hashes disabled
- [ ] **ING-09.06** Do not claim exact content equivalence without evidence
- [ ] **ING-09.07** Avoid merging incompatible editions
- [ ] **ING-09.08** Support configurable duplicate handling and review
- [ ] **ING-09.09** Reuse existing canonical records and preserve user history

**Acceptance:** Hash-disabled external files can register without false exact-duplicate claims.

## ING-10 — Stage 05: Metadata reconciliation

- [ ] **ING-10.01** Collect all enabled applicable independent provider candidates
- [ ] **ING-10.02** Normalize values before voting
- [ ] **ING-10.03** Reuse canonical genre and language aliases
- [ ] **ING-10.04** Support equal consensus or existing weighted strategy
- [ ] **ING-10.05** Abstain on no result or unavailable provider
- [ ] **ING-10.06** Accept valid single-source result
- [ ] **ING-10.07** Resolve ties using existing metadata then provider priority
- [ ] **ING-10.08** Deduplicate upstream source votes across cache, dump and API
- [ ] **ING-10.09** Keep edition-compatible candidates together
- [ ] **ING-10.10** Treat explicit user edits as authoritative source
- [ ] **ING-10.11** Protect individual fields and allow explicit unlock
- [ ] **ING-10.12** Persist selected and conflicting candidates with provenance
- [ ] **ING-10.13** Aggregate canonical genres without inventing unknown genres
- [ ] **ING-10.14** Allow blank optional fields
- [ ] **ING-10.15** Define module-specific identity completeness
- [ ] **ING-10.16** Separate database enrichment from physical file writeback
- [ ] **ING-10.17** Allow bypass of enrichment or writeback independently
- [ ] **ING-10.18** Support targeted alias renormalization without remote requests
- [ ] **ING-10.19** Recheck field protection at commit time

**Acceptance:** 7 of 12 votes wins in consensus; weighted mode uses existing weights; en/eng/English converge; user edits survive concurrent enrichment.

## ING-11 — Provider cache and API protection

- [ ] **ING-11.01** Persist provider-specific raw response cache across batches and users
- [ ] **ING-11.02** Use normalized keys and stable identifiers
- [ ] **ING-11.03** Separate positive, negative and transient failure entries
- [ ] **ING-11.04** Support provider-aware expiration and bounded storage
- [ ] **ING-11.05** Coalesce concurrent identical requests
- [ ] **ING-11.06** Share rate, concurrency and daily budgets across workers
- [ ] **ING-11.07** Honor Retry-After and provider terms
- [ ] **ING-11.08** Reserve capacity for interactive requests where permitted
- [ ] **ING-11.09** Implement provider-wide circuit breaker and limited recovery probes
- [ ] **ING-11.10** Defer failed requests instead of immediate per-file retries
- [ ] **ING-11.11** Treat authentication failure as administrative issue
- [ ] **ING-11.12** Configure per-module bulk thresholds across intake routes
- [ ] **ING-11.13** Support local/cache/embedded-only, deferred remote and approval policies
- [ ] **ING-11.14** Prevent small repeated batches bypassing global budgets
- [ ] **ING-11.15** Reuse work, album and artist lookups
- [ ] **ING-11.16** Expose cache and provider health metrics

**Acceptance:** A provider outage during 50k imports does not generate 50k repeated failing requests.

## ING-12 — Local datasets and mirrors

- [ ] **ING-12.01** Define provider dataset manifest and adapter contract
- [ ] **ING-12.02** Implement Open Library and MusicBrainz initial adapters after format/license review
- [ ] **ING-12.03** Offer UI download of latest official release
- [ ] **ING-12.04** Support registered and administrator-defined mirrors
- [ ] **ING-12.05** Support local archive import and designated dataset storage
- [ ] **ING-12.06** Validate URLs, redirects and network access; protect against SSRF
- [ ] **ING-12.07** Check disk space and supported format
- [ ] **ING-12.08** Support resumable downloads and published checksums where available
- [ ] **ING-12.09** Extract safely and index through background jobs
- [ ] **ING-12.10** Isolate lookup datasets from canonical library tables
- [ ] **ING-12.11** Benchmark storage/index approach before selecting implementation
- [ ] **ING-12.12** Stage updates separately and atomically activate validated version
- [ ] **ING-12.13** Retain previous working dataset on failure
- [ ] **ING-12.14** Support manual, notify and automatic update modes
- [ ] **ING-12.15** Support archive retention and dataset removal
- [ ] **ING-12.16** Expose progress, version, size and errors
- [ ] **ING-12.17** Use same provider identity for local/cache/remote votes

**Acceptance:** Failed dataset update leaves old version usable; local ingestion requires no API calls.

## ING-13 — Deferred enrichment

- [ ] **ING-13.01** Persist pending logical metadata subjects rather than duplicate file requests
- [ ] **ING-13.02** Publish usable media with Marked for enrichment status
- [ ] **ING-13.03** Keep enrichment status independent of ingestion outcome
- [ ] **ING-13.04** Use nonconfigurable random 31–150 minute delay after each cycle
- [ ] **ING-13.05** Persist next eligible execution and prevent overlapping cycles
- [ ] **ING-13.06** Do not replay missed cycles after downtime
- [ ] **ING-13.07** Process small internally bounded batches
- [ ] **ING-13.08** Use oldest eligible ordering with module fairness
- [ ] **ING-13.09** Recheck embedded data, datasets and cache before remote calls
- [ ] **ING-13.10** Respect provider budgets and circuit breakers
- [ ] **ING-13.11** Allow enable, disable, pause and authorized manual request
- [ ] **ING-13.12** Retry transient failures later, including end-of-import opportunity
- [ ] **ING-13.13** Distinguish no new metadata from failed retrieval
- [ ] **ING-13.14** Mark sufficiently complete items complete; incomplete identity needs review
- [ ] **ING-13.15** Avoid infinite retries; retain unresolved reason and manual retry
- [ ] **ING-13.16** Make pending items eligible for local-only processing after dataset activation
- [ ] **ING-13.17** Protect user edits and update affected indexes
- [ ] **ING-13.18** Expose queue status and aggregated exceptions without per-cycle notifications

**Acceptance:** Published media stays usable; scheduler persists jitter and never floods providers after restart.

## ING-14 — Stage 06: Conversion and normalization

- [ ] **ING-14.01** Define target representation contracts including EPUB 3.3
- [ ] **ING-14.02** Register selectable converter adapters per file type
- [ ] **ING-14.03** Evaluate Storyteller library/service integration and licensing
- [ ] **ING-14.04** Test Storyteller before selecting it as default for supported operations
- [ ] **ING-14.05** Validate generated EPUB using suitable conformance checks
- [ ] **ING-14.06** Skip compliant input when policy permits
- [ ] **ING-14.07** Preserve source on failed conversion
- [ ] **ING-14.08** Track derived artifacts and conversion provenance
- [ ] **ING-14.09** Support optional conversion and configured fallback
- [ ] **ING-14.10** Defer Calibre-like TOC stripping/regeneration to V2

**Acceptance:** Alternative converter can replace Storyteller; invalid output never replaces a valid original.

## ING-15 — Stage 07: Enhancement

- [ ] **ING-15.01** Register independent enhancement capabilities
- [ ] **ING-15.02** Support EPUB Media Overlays in V1
- [ ] **ING-15.03** Evaluate Storyteller alignment capability separately from conversion
- [ ] **ING-15.04** Support applicable artwork, chapters and other module enhancements
- [ ] **ING-15.05** Declare heavy processor resource requirements
- [ ] **ING-15.06** Limit concurrency independently of light ingestion jobs
- [ ] **ING-15.07** Support optional skip, defer and retry
- [ ] **ING-15.08** Publish usable representation before optional enhancement when permitted
- [ ] **ING-15.09** Validate enhancement artifacts before attachment

**Acceptance:** Small hosts can limit heavy jobs without stopping normal ingestion.

## ING-16 — Stage 08: Organization

- [ ] **ING-16.01** Reuse existing file and directory naming patterns
- [ ] **ING-16.02** Reference naming patterns from profiles
- [ ] **ING-16.03** Resolve explicit destination rules and module default mount
- [ ] **ING-16.04** Support profile destination overrides
- [ ] **ING-16.05** Preview resulting paths and detect collisions
- [ ] **ING-16.06** Sanitize names and enforce allowed roots
- [ ] **ING-16.07** Never silently overwrite unrelated media
- [ ] **ING-16.08** Hold in staging if no eligible destination exists

**Acceptance:** Books route to books mounts and comics can route to a dedicated destination.

## ING-17 — Stage 09: Storage and verification

- [ ] **ING-17.01** Distinguish staging, managed destination and external mounts
- [ ] **ING-17.02** Support copy, move, reference and opt-in hardlink
- [ ] **ING-17.03** Default hardlinks off per mount
- [ ] **ING-17.04** Treat hardlinked content as shared; detach before authorized mutation
- [ ] **ING-17.05** Enforce mount-level write, move, delete and hash permissions
- [ ] **ING-17.06** Copy to temporary destination, verify, commit then retire source
- [ ] **ING-17.07** Use suitable verification without persisting content hash when disabled
- [ ] **ING-17.08** Support preserve, archive, delete-after-verification and time-limited retention policies
- [ ] **ING-17.09** Recover interrupted cross-volume transfers
- [ ] **ING-17.10** Prevent source retirement before durable registration
- [ ] **ING-17.11** Clean abandoned artifacts only after recovery checks
- [ ] **ING-17.12** Handle disk exhaustion safely
- [ ] **ING-17.13** Keep failed files in staging; optional quarantine

**Acceptance:** Crash or full disk never destroys the only valid copy; external source remains untouched by default.

## ING-18 — Stage 10: Publication and reporting

- [ ] **ING-18.01** Register canonical library records transactionally
- [ ] **ING-18.02** Publish ready items or groups incrementally in internally tuned batches
- [ ] **ING-18.03** Avoid waiting for whole import or optional deferred enrichment
- [ ] **ING-18.04** Index published media and emit normal library events
- [ ] **ING-18.05** Maintain idempotent publication and recovery
- [ ] **ING-18.06** Distinguish completed, partial, needs attention, failed, duplicate, unsupported and cancelled
- [ ] **ING-18.07** Treat policy skips and deferred enrichment as expected outcomes
- [ ] **ING-18.08** Finalize batch when items settle, not when deferred enrichment finishes
- [ ] **ING-18.09** Deliver concise summary with detailed grouped exceptions
- [ ] **ING-18.10** Provide retry, correct, accept partial, dismiss and export actions
- [ ] **ING-18.11** Notify initiator and configured recipients; systemic failures early
- [ ] **ING-18.12** Retain report after notification dismissal
- [ ] **ING-18.13** Support CSV and JSON report export

**Acceptance:** Perfect files appear early during hours-long imports; report emphasizes failures rather than successful individual files.

## ING-19 — External media management

- [ ] **ING-19.01** Allow mounts marked externally managed (including arr applications)
- [ ] **ING-19.02** Run applicable partial pipeline in place
- [ ] **ING-19.03** Default source mutation, renaming, moving and conversion off
- [ ] **ING-19.04** Allow hashing disabled without blocking enrichment
- [ ] **ING-19.05** Store derivatives in managed storage by default
- [ ] **ING-19.06** Detect missing, moved and changed files
- [ ] **ING-19.07** Attempt reassociation without hashes
- [ ] **ING-19.08** Preserve user history by default; support configurable removal policy
- [ ] **ING-19.09** Avoid watcher feedback loops and duplicate registration
- [ ] **ING-19.10** Apply mount-specific hardlink opt-in independently

**Acceptance:** External library synchronization never unexpectedly reorganizes or deletes source media.

## ING-20 — Administration and review

- [ ] **ING-20.01** Build overview with module/file-type routing and profile selection
- [ ] **ING-20.02** Provide individual pages for all ten stages
- [ ] **ING-20.03** Configure replacement and ordered hooks on relevant stage page
- [ ] **ING-20.04** Reuse provider, storage and plugin settings rather than duplicate them
- [ ] **ING-20.05** Show effective policy and dry-run destination/operations
- [ ] **ING-20.06** Expose batch and item progress with stage drilldown
- [ ] **ING-20.07** Virtualize large lists and paginate server-side
- [ ] **ING-20.08** Show enrichment filter and detail-page status
- [ ] **ING-20.09** Provide bulk review and retry controls
- [ ] **ING-20.10** Show provider cache, budgets, datasets and failures
- [ ] **ING-20.11** Use shared Tasks & Jobs for execution controls
- [ ] **ING-20.12** Enforce administrative authorization and redact secrets

**Acceptance:** Administrator can explain exactly what will happen to an EPUB before importing it.

## ING-21 — Reprocessing and recovery

- [ ] **ING-21.01** Retry same durable item rather than create duplicates
- [ ] **ING-21.02** Compute dependency closure for targeted stage reruns
- [ ] **ING-21.03** Reuse valid artifacts and invalidate stale downstream outputs
- [ ] **ING-21.04** Allow metadata-only refresh and alias-only renormalization
- [ ] **ING-21.05** Reconcile filesystem and database after interruption
- [ ] **ING-21.06** Preserve already published media on cancellation
- [ ] **ING-21.07** Respect current permissions and protected fields
- [ ] **ING-21.08** Record policy changes and explicit reprocessing decisions

**Acceptance:** Retrying a failed enhancement does not repeat successful conversion or delete published media.

## ING-22 — Cross-module integration

- [ ] **ING-22.01** Inventory Books, Audiobooks, Music, Movies, TV and other enabled module contracts
- [ ] **ING-22.02** Register supported processors and file types per module
- [ ] **ING-22.03** Support album and multifile audiobook grouping
- [ ] **ING-22.04** Preserve module-specific metadata and relationships
- [ ] **ING-22.05** Distinguish unsupported reader rendering from ingest support
- [ ] **ING-22.06** Verify canonical search, shelves and user history integration
- [ ] **ING-22.07** Document unsupported formats and module gaps explicitly

**Acceptance:** Mixed-media import routes supported formats correctly; no module silently uses book-only assumptions.

## ING-23 — Stress and acceptance tests

- [ ] **ING-23.01** Test 10-file browser upload and configured limit override
- [ ] **ING-23.02** Test 1k mixed media files
- [ ] **ING-23.03** Test 50k books and 1k movies
- [ ] **ING-23.04** Test 100k music tracks and 200k migration workload
- [ ] **ING-23.05** Use legal open datasets or synthetic fixtures; mock remote providers
- [ ] **ING-23.06** Measure time to first publication and sustained throughput
- [ ] **ING-23.07** Measure memory, temporary disk, database growth and queue age
- [ ] **ING-23.08** Measure API request counts and cache hit rate
- [ ] **ING-23.09** Test low-resource host and UI responsiveness
- [ ] **ING-23.10** Inject provider outage, worker crash and server restart
- [ ] **ING-23.11** Test disk exhaustion and interrupted transfer
- [ ] **ING-23.12** Test read-only and hardlinked mounts
- [ ] **ING-23.13** Test dataset replacement during enrichment
- [ ] **ING-23.14** Test concurrent user edits and alias changes
- [ ] **ING-23.15** Test plugin replacement, hook ordering and incompatible dependencies
- [ ] **ING-23.16** Record reproducible benchmarks and release thresholds

**Acceptance:** No data loss, duplicate publication or uncontrolled API traffic; resource ceilings and recovery demonstrated.

## ING-24 — Release and future boundaries

- [ ] **ING-24.01** Document pipeline and processor contracts
- [ ] **ING-24.02** Document profile presets and configuration APIs for future setup wizard
- [ ] **ING-24.03** Provide balanced, low-resource, external and bulk/offline preset foundations
- [ ] **ING-24.04** Keep wizard UI deferred
- [ ] **ING-24.05** Keep arbitrary executable plugin installation deferred
- [ ] **ING-24.06** Keep advanced TOC rebuilding deferred
- [ ] **ING-24.07** Reconcile cross-module V1 scope and EPUB overlay acceptance
- [ ] **ING-24.08** Link task dependencies and master release gates

**Acceptance:** All V1 requirements have evidence or explicit approved deferral.

## Completion

- [ ] Record implementation evidence, migration results and test artifacts for every requirement.
- [ ] Link this backlog from `todo.md` and reconcile `V1-SCOPE.md`; move deferred items to `todo_v2.md`.
- [ ] Document unresolved release blockers explicitly.
