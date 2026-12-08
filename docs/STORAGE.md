# Feylore — Storage architecture

**Status:** V1 target architecture; implementation verification required.

## 1. Purpose and boundaries

Storage owns the relationship between canonical media records and physical files: configured roots, ownership, permissions, destination selection, naming, transfer, verification, retention, availability and reconciliation. A library is a logical collection, not a filesystem root. A mount is a configured path visible to the Feylore runtime, not necessarily a separate physical disk or Docker volume. Multiple libraries may use a mount and a library may use multiple mounts, subject to authorization and routing.

| Companion specification | Responsibility |
|---|---|
| [INGESTION.md](INGESTION.md) | Intake, processing profiles, stages 08–10 and publication |
| [METADATA.md](METADATA.md) | Canonical identity, metadata reconciliation and writeback policy |
| [TASKS_AND_JOBS.md](TASKS_AND_JOBS.md) | Execution, scheduling, resource controls and recovery |
| [PLUGINS.md](PLUGINS.md) | Adapter registration, capability contracts and permissions |
| [todo_ingestion.md](todo_ingestion.md) | ING-03, ING-04, ING-16–19 and storage acceptance tests |
| [todo_tasks.md](todo_tasks.md) | TASK-09 storage maintenance and shared execution infrastructure |

Reuse existing storage, naming, library and identity services after auditing them. Names in this document describe logical contracts rather than mandated new tables or classes.

## 2. Architectural invariants

- Storage ownership and permissions constrain every import profile, processor, plugin and administrative operation.
- Managed intake normally moves accepted media from staging into a persistent module destination; ordinary library scans index existing files without creating managed ingestion items.
- Externally managed media is referenced and enriched in place by default. No implicit rename, conversion, deletion or writeback.
- Hardlinks are disabled by default and explicitly enabled per mount. Shared bytes must not be modified in place.
- Hashing is configurable independently of ownership. A missing hash is valid; weak identity evidence must never be presented as exact content equality.
- Never overwrite unrelated media or destroy the only valid copy during a transfer, conversion, cancellation or recovery.
- Filesystem operations and database transactions are not jointly atomic. Durable transfer intent and reconciliation bridge that boundary.
- Library identity and user history survive path changes, temporary unavailability and representation replacement.
- Storage operations are bounded, observable, resumable where safe and independent of the size of the overall import.

## 3. Mounts and ownership

Mounts have stable identifiers, a runtime-visible root, display name, purpose, ownership policy, allowed modules, access restrictions and operational state. Do not infer ownership from a directory name or from whether the operating system permits writing.

| Role | Purpose | Default behavior |
|---|---|---|
| Ingestion/staging | Incoming managed files and streamed uploads | Discover stable files; transfer accepted media to module destinations |
| Managed media | Persistent library representations | Read, organize and write according to policy |
| External media | Chaptarr, other arr applications or independently maintained collections | Reference and synchronize in place; source mutation off |
| Read-only media | Collections that must not be modified | Inspect and reference only |
| Temporary workspace | Conversion, extraction and transfer artifacts | Bounded, leased, recoverable cleanup |
| Managed derivatives | Artwork, overlays and other generated representations | Managed lifecycle independent of external source |
| Archive/quarantine | Retained originals or failed inputs | Explicit routing and retention; excluded from normal intake |
| Metadata datasets | Provider archives and lookup indexes | Managed by metadata dataset jobs; excluded from media scans |

These are logical roles; they need not each require a separate container mount. Read-only is also an access constraint applicable to other roles. A root may support compatible roles only if discovery boundaries and ownership are unambiguous. Reject overlapping active intake roots or explicitly exclude nested paths. Never watch temporary, archive, dataset or destination paths as incoming media by accident.

### 3.1 Deployment and validation

Use runtime-visible paths, not host paths that the container cannot access. The administrator provisions bind mounts or volumes outside Feylore; Feylore does not need Docker socket access or host mount privileges. Validate existence, directory type, accessibility, actual read/write capabilities, free space where available and filesystem features required by the policy. A mount may be temporarily unavailable without being removed from configuration. Avoid creating a replacement directory on the container root filesystem when an expected mount is missing. Where deployment supports it, use a configured identity marker or equivalent check to distinguish the intended volume from an empty fallback directory.

Mount paths and credentials are administrative data. Store references to credentials rather than exporting secrets. API and worker processes must resolve the same logical mount and see compatible contents. Multi-host workers require verified shared access or explicit job placement; do not assume local paths are shared.

### 3.2 Permissions

Represent capabilities independently: discover/list, read, extract, hash, reference, create managed files, create derivatives, write metadata, convert, rename, move, delete/retire, hardlink and archive/quarantine. Separate source permissions from destination permissions. Read-only and external defaults deny source mutation; actual OS restrictions always win. A policy may narrow but not widen mount permissions. Enabling hardlinks does not authorize writeback or deletion. Explicitly validate permissions again at execution and commit, not only when configuring a profile.

## 4. Logical identity and physical representations

Use existing Work / Edition / Item relationships where applicable; other modules retain their established identity models. Physical ownership records must not be confused with digital file paths. A physical book can exist without a digital representation, and removing a digital file must not remove physical ownership.

A representation records a stable identifier, owning canonical entity, format, role (original, primary, alternate, derivative), availability, provenance and one or more permitted file references as supported by the existing model. A file reference identifies mount plus normalized relative path, size, observed modification time, optional content hash with algorithm/version, and available filesystem identity hints. Absolute runtime paths are resolved by the storage service. A path is a locator, not a canonical media identifier. Multiple editions and alternate formats must not be collapsed merely because names match.

Group related files for albums, multifile audiobooks, multipart video and sidecars. Group publication requires the representations declared mandatory by the profile; optional derivatives may arrive later. Do not treat a missing optional cover as a missing album. Keep track ordering and group membership separate from directory naming. File-level and group-level outcomes remain traceable.

## 5. Import policies and destination routing

Ingestion profiles are named, versioned import policies primarily targeting file types, optionally module and mount. Storage settings referenced by a profile include destination rule, naming pattern, transfer mode, hash policy, duplicate behavior, original retention, source mutation and failure handling. Reuse the existing naming pattern service. Do not introduce a second template language.

Resolve instance defaults, module defaults, matching file-type profile, mount assignment or permitted override, and authorized import override in the order defined by INGESTION.md. Matching profiles have deterministic priority. Mount permissions, current safety restrictions and actual filesystem capability constrain the result. Snapshot the effective policy for execution; permission revocation still applies at the next safe boundary.

Destination routing uses explicit rules and a module default. A profile may override the default with an eligible destination, e.g. CBZ to comics, EPUB to general books, FLAC to music. Resolve actual classified format, not extension alone. If multiple rules match, use explicit priority and reject ambiguous ties. Do not silently choose an arbitrary writable mount, spill to another volume or create a new volume. If no destination is eligible, retain staging and mark for attention. Capacity-based routing may be supported only as an explicitly configured rule, not an implicit fallback.

Dry runs show effective profile, source ownership, proposed destination, naming pattern, transfer mode, hash behavior, estimated temporary and final space, retention and conflicts. They must not move files, mutate tags, publish records or call remote providers merely to preview a path. Unknown metadata-dependent paths are marked provisional. Revalidate all conditions at execution.

## 6. Naming and organization

Existing file and directory patterns are reusable, versioned references selected by profiles or module defaults. Naming is a deterministic plan generated from canonical metadata and representation properties. Preserve actual format extensions; do not label a file EPUB 3.3 merely because its name changed. Support module-specific patterns and group layouts through the existing naming engine.

Validate expanded paths: prohibit traversal, absolute escapes, reserved names, control characters and invalid separators; account for case-insensitive filesystems, Unicode normalization, component and total path length. Missing optional fields use documented fallback behavior; missing required naming inputs trigger review or an explicitly configured fallback. Keep original source names in provenance. Do not use raw provider text as an unchecked path.

Reserve destination paths before transfer with concurrency-safe coordination and verify actual filesystem occupancy. Distinguish exact duplicate, alternate representation, same canonical identity with different content, and unrelated collision. Never overwrite unrelated content. Explicit conflict policies may retain both using deterministic disambiguation, skip a verified duplicate, or request review. Replacing a representation requires an explicit authorized policy and recoverable commit; it is not ordinary collision handling.

Metadata edits do not automatically rename or move files. Reorganization is a separate previewable task or explicitly enabled policy, using the same transfer protocol. External mounts remain excluded unless source mutation is explicitly authorized. Avoid watcher feedback loops from Feylore-generated paths.

## 7. Transfer modes

| Mode | Semantics | Constraints |
|---|---|---|
| Copy | Create independent destination; retain source | Verify destination before registration |
| Move | Create verified destination, register, then retire source | Requires retirement permission; retention policy must permit |
| Reference | Register existing permitted file in place | No implied ownership transfer or source modification |
| Hardlink | Create another directory entry for shared bytes | Explicit mount opt-in, compatible filesystem, no in-place mutation |

Managed staging normally uses move semantics. Preserve-original policies can instead retain or archive the source. A cross-volume move is a copy followed by verified registration and source retirement. A same-filesystem optimization is allowed only if it preserves equivalent recovery and source safety. Do not assume rename is atomic across devices or network filesystems. Temporary destination files should be on the destination filesystem where feasible so finalization does not require another cross-device transfer.

### 7.1 Hardlinks

Hardlinks are off by default on every mount. Enable explicitly on participating mounts according to the transfer policy and verify actual filesystem support. Hardlinks cannot cross filesystems; container bind-mount layouts may also prevent linking. If linking fails, use copy only when the effective policy explicitly permits fallback; otherwise report a recoverable issue. Never silently substitute a symlink.

A hardlink shares the same underlying bytes. Before authorized conversion or tag writeback, create an independent verified artifact and replace only the Feylore-owned directory entry through the commit protocol. Never modify shared bytes in place. Unlinking one authorized entry is distinct from deleting another application's path. External changes may still alter a shared representation; reconcile observed changes and invalidate stale technical evidence. Do not claim hardlinks provide immutable backups or independent copies.

## 8. Hashing, verification and duplicate detection

Hash policy supports full content hashing, on-demand hashing and disabled hashing. Disabled means no content hash computation or persistence for that operation unless the administrator explicitly authorizes a different policy; verification still occurs. Existing hashes must be treated as stale when the observed file changes. Do not use filesystem timestamps or size alone as cryptographic proof.

| Evidence | Appropriate use |
|---|---|
| Content hash with algorithm and valid observation | Strong content equivalence evidence |
| Mount/path and observed size/mtime | Change detection and candidate matching |
| Filesystem identity hints | Local move detection where reliable; not global identity |
| Embedded identifiers and canonical metadata | Work/edition/representation matching, not byte equality |
| External manager identifiers, when available | Reassociation evidence, not proof of identical bytes |

Verify transfers against expected artifact size, completed I/O, source stability and format-specific validation. When hashing is disabled, a streaming byte comparison may be used where exact transfer verification is required and feasible without retaining a hash. For generated artifacts validate the expected format and structural integrity rather than comparing to the original bytes. A failed or incomplete verification blocks source retirement. Record verification method, result and limitations. Reference mode verifies accessibility and identity evidence, not a nonexistent copy.

Exact duplicate decisions require sufficiently strong evidence. Identity-only candidates may be linked to an existing canonical work but must not cause destructive deduplication. Hashing and verification must be streamed and resource-bounded; no whole-file buffering for large video or archives.

## 9. Durable transfer and publication protocol

The storage service owns transfer intent and verification; ingestion owns canonical registration and publication. The protocol is shared by ingestion, reorganization, replacement and authorized writeback.

```mermaid
flowchart TD
  A[Resolve policy and reserve destination] --> B[Persist transfer intent]
  B --> C[Create temporary artifact or validate reference]
  C --> D{Verification passes?}
  D -->|No| E[Preserve source and record failure]
  D -->|Yes| F[Finalize destination without unrelated overwrite]
  F --> G[Persist destination checkpoint]
  G --> H[Commit canonical registration and publication intent]
  H --> I{Retirement permitted?}
  I -->|Yes| J[Revalidate source and retire]
  I -->|No| K[Retain source]
  J --> L[Settle or report cleanup exception]
  K --> L
```

Persist source identity, destination reservation, operation ID, policy version, artifact references, verification evidence and checkpoints. Use stable idempotency keys. Finalization must not overwrite unrelated files; use platform-supported no-clobber primitives or an equivalent safe mechanism. Flush data and relevant filesystem metadata where supported and required by the durability policy. A filesystem that cannot provide required guarantees must be reported rather than assumed safe.

Canonical registration and durable publication/indexing intent commit together in the database. Ready items or groups publish incrementally, not after the entire batch. Source retirement is authorized only after the registration commit is durable and the source still matches the verified observation. If the source changed, do not delete the new content. A retirement failure after publication is a cleanup exception, not a reason to undo a valid library entry.

### 9.1 Recovery matrix

| Interruption | Recovery |
|---|---|
| Before temporary artifact is complete | Preserve source; resume if supported or discard only owned incomplete artifact and retry |
| After verification, before finalization | Revalidate evidence and reservation; finalize or retry |
| After finalization, before database commit | Reconcile intent and destination; adopt verified artifact idempotently or hold for review |
| After database commit, before retirement | Preserve published record; revalidate source and finish authorized retirement |
| After retirement, before final checkpoint | Confirm durable destination and registration; settle without repeating destructive action |
| Destination missing or changed unexpectedly | Mark unavailable or review; do not retire source |
| Source and destination both ambiguous | Stop destructive operations; report actionable exception |

Recover expired execution leases through Tasks & Jobs. A missing job is not evidence that an artifact is abandoned. Never delete an unrecognized file to make recovery succeed. Cancellation stops at safe boundaries and preserves published media; retries reuse valid artifacts and checkpoints.

## 10. Original retention and deletion

Original retention is an import policy, not a global requirement. Support preserve in place, archive to an explicitly selected root, delete after verified registration, and time-limited retention. For a 200,000-file migration, administrators must be able to avoid retaining duplicate originals. Conversely, a preservation-oriented profile may retain every original. Retention applies separately to original inputs and generated representations.

Archive transfers follow the same verification and recovery requirements. Retained staging inputs must be marked settled so watchers do not import them repeatedly. Time-limited deletion requires durable registration, expiry, current permission, no active lease, and revalidation of the exact source identity. A retention task must not delete a newly replaced file at an old path. If the destination is unavailable or verification evidence is invalid, defer retirement and report.

Failed sources stay in staging by default. Optional quarantine is an explicit policy and destination, not an automatic destructive action. Quarantine preserves provenance and allows retry or return to staging. External and read-only sources are not quarantined by moving them unless expressly authorized.

Distinguish removing a library reference, deleting a managed representation, deleting a canonical record, and deleting physical files. User-facing actions must state which operation is requested. Shared references and user history must be considered before destructive changes. External file deletion is denied by default. No automatic orphan cleanup may infer deletion permission from absence of a library record.

## 11. External media management and reconciliation

Administrators can mark a mount as externally managed (including Chaptarr or other arr-managed folders). This is an ownership preset, not a requirement for an arr API connection. Run the applicable partial pipeline: discover, validate, extract, identify, optionally enrich, register and index. Skip source conversion, renaming, moving and writeback by default. Hashing can be disabled without blocking enrichment. Derived representations and artwork default to Feylore-managed storage.

Watchers and periodic scans detect additions, changes, moves and missing files. Use stable mount/path observations, available identifiers and metadata evidence to reassociate moved media without hashes. Ambiguous matches require review rather than silently merging unrelated items. Changed files invalidate stale technical metadata and hashes; reinspection must preserve user-authoritative fields. Avoid treating every external rename as a new canonical work.

Default missing-file behavior is mark unavailable and preserve identity, shelves, progress, ratings and history. Administrators may configure removal policy, but removal of a reference is not permission to delete external files. Distinguish a confirmed missing file from an unavailable mount, permission failure or interrupted scan. Do not mass-mark media missing after a failed or incomplete enumeration. Reconcile only against a successfully completed scan scope. A restored mount or file should recover availability without recreating user history.

## 12. Discovery, scans and mount lifecycle

Watched intake combines filesystem events, stability checks, startup reconciliation and periodic scans. Files still being copied or downloaded are not eligible. Stability evidence may include repeated size/mtime observations, known temporary extensions and successful access; no single observation guarantees completeness. Recheck before destructive operations. Group arrivals into bounded logical batches without indefinitely delaying publication.

Ordinary library scans index in place and do not create managed ingest items. External synchronization may invoke registered partial processors through shared task contracts without changing ownership. Repeated events and overlapping scans must deduplicate work. Persist failure observations so unchanged corrupt files do not enter an endless retry loop; explicit retry or changed evidence can make them eligible again.

Mount disablement stops new work and safely drains or pauses dependent operations. Path changes require validation and explicit migration/reassociation; do not silently reinterpret all relative paths against an unrelated root. Mount removal must show affected references, active jobs and retained artifacts. Default to preserving records as unavailable until reassigned or explicitly removed. Never delete files as a side effect of removing a mount configuration.

## 13. Temporary storage, derivatives and capacity

Track temporary artifacts by operation, owner, purpose, expected size, lease and lifecycle state. Conversion and extraction processors receive bounded workspaces rather than unrestricted filesystem access. Enforce archive expansion limits, file counts and resource ceilings. Separate temporary, persistent media, dataset and derivative budgets where practical. Estimate peak space including original, output, transfer temporary file and dataset staging; hardlinks do not imply zero future space requirements.

Use live free-space checks and coordinated reservations across workers to avoid oversubscription. Estimates are not guarantees; handle actual ENOSPC and quota errors safely. Pause or defer work when minimum free space would be violated. Never delete unrelated media to make room. Release reservations on settled operations or verified recovery.

Derivative records link to source representation and processor/version. Reuse valid derivatives where policy permits; mark stale when source changes. Artwork, overlays and generated representations have explicit retention and regeneration rules. Cleanup must check canonical references, active leases, pending transfer intents and ownership. Shared artifacts cannot be removed while still referenced. Provider dataset archives and indexes follow METADATA.md activation and retention rules.

## 14. Plugin-native storage operations

Register source discovery adapters, format-aware validators, naming/organization strategies, transfer adapters and derivative writers through shared capability contracts. Built-in implementations should be independently testable and replaceable where practical. The orchestrator requests a capability, not a concrete package. Adapters declare supported filesystem features, formats, permissions, resource needs, cancellation and verification behavior.

Core retains authority over allowed roots, authorization, ownership, destination reservations, durable intent, verification requirements, canonical registration and retirement. Plugins return typed plans/results and artifacts; they cannot grant themselves permissions or independently delete sources. Before/after hooks cannot bypass mandatory checks. Arbitrary external executable loading remains V2; V1 supports bundled adapters and internal contracts. Do not imply that remote object storage or arbitrary network protocols are already supported.

## 15. Administration and presets

Storage administration owns mounts, ownership presets, capability settings, naming patterns, destination rules, retention and capacity controls. Ingestion stage 08 references naming and routing; stage 09 references transfer and verification. Metadata owns writeback intent; Storage authorizes physical mutation. Tasks & Jobs owns execution and monitoring. Plugins owns installation and capability registration.

Expose mount health, accessibility, role, allowed modules, capacity where measurable, active reservations, missing media counts, pending retirement, failed transfers and last successful reconciliation. Provide validation, preview, test access, reconcile, authorized retry and configuration export without secrets. Ordinary users should not see sensitive host paths unless authorized. Reports group exceptions by mount and cause.

Provide composable presets for managed ingestion, external management, read-only collections, preservation and large migration. Hardlinks remain off in all defaults unless explicitly enabled. Presets reference existing naming patterns and file-type profiles. Future setup wizard uses the same versioned schemas and validation APIs; it does not create a parallel storage configuration model. Internal lease timing, transfer buffer sizes and transaction chunk sizes are not ordinary user settings.

## 16. Scheduled maintenance

Register storage tasks through Tasks & Jobs, not independent cron processes. Suggested defaults align with TASK-09: continuous watcher, hourly staging reconciliation, weekly media reconciliation, missing/orphan review, temporary cleanup, derivative cleanup, optional integrity sampling and opt-in monthly comprehensive audit. Spread expensive work across the week; actual schedules are owned by TASKS_AND_JOBS.md. Respect mount availability, ownership, hash policy, shared resource budgets and task overlap constraints.

Maintenance is non-destructive by default. Orphan detection reports candidates, not automatic deletion. Retention and cleanup tasks execute only explicit policies with current evidence. Large scans are paginated or streamed, checkpointed where useful and do not block interactive access. Record counts, bytes, duration, skipped items and actionable exceptions. Notify systemic failures early and aggregate routine results.

## 17. Security and operational correctness

Resolve paths under authorized roots using platform-appropriate containment checks. Reject traversal, unsafe symlink escapes, device files and unexpected special files. Do not follow symlinks by default; any future permitted behavior must validate resolved targets and avoid cycles. Protect against path substitution between validation and use with safe filesystem primitives where available and revalidation at destructive boundaries. Treat archives, tags, filenames and plugin outputs as untrusted.

Enforce least privilege at OS/container and application layers. Read-only mounts should be mounted read-only at deployment where possible. Avoid exposing arbitrary filesystem browsing to non-admin users. Stream downloads and uploads, bound extraction and reject malformed paths. Logs and exports redact credentials and restrict sensitive paths. No plugin or job can bypass ownership or authorization. Record administrative policy changes and destructive operations with actor, scope, reason and result.

## 18. Acceptance and release gates

| Scenario | Required result |
|---|---|
| Mixed EPUB, PDF, CBZ and music staging import | Correct profile, module destination and existing naming pattern |
| Multiple eligible mounts or missing destination | Deterministic explicit route or safe staging review |
| Concurrent same-name files | No unrelated overwrite; deterministic conflict handling |
| Cross-volume move interrupted at each checkpoint | Recover without losing the only valid copy or duplicate registration |
| Full disk during conversion or transfer | Safe interruption, source retained, actionable report |
| Hardlinks disabled | No link creation by default |
| Hardlink-enabled external source and writeback | Independent artifact; external bytes unchanged |
| Unsupported hardlink filesystem | Explicit allowed fallback or recoverable failure |
| Hash-disabled external mount | Enrichment and registration without content hashing; no false exact-duplicate claim |
| Source changes after verification | Retirement blocked pending revalidation |
| Preserve/archive/delete/time-limited policies | Correct original lifecycle with verified registration |
| Failed source and optional quarantine | Default remains in staging; explicit quarantine recoverable |
| External file rename, change and removal | Reassociate where safe; preserve history and availability semantics |
| Mount outage or incomplete scan | No mass deletion or false confirmed missing state |
| Read-only mount and malicious plugin path | No unauthorized mutation or root escape |
| Active temporary artifact during cleanup | Artifact preserved until safe reconciliation |
| Ordinary library scan | No managed ingest items or unexpected file moves |
| 50k books / 100k tracks / 200k mixed migration | Bounded memory, disk and queue pressure; incremental publication |
| Concurrent user edit and file reorganization | Canonical identity and user metadata preserved |
| Restart after registration before retirement | Published media retained; cleanup resumes safely |

Measure transfer throughput, time to first publication, peak temporary space, reservation accuracy, scan duration, database growth and recovery outcomes on representative low-resource and larger hosts. Test actual supported deployment filesystems rather than assume local filesystem semantics apply to NAS or network mounts.

## 19. Scope and implementation verification

V1 includes managed staging-to-module routing, external partial processing, read-only access, existing naming patterns, copy/move/reference and opt-in hardlinks, configurable hashing and retention, recoverable transfers, incremental publication, mount reconciliation and scheduled maintenance. V1 foundations support future setup wizard and external plugins. Arbitrary external executable loading is V2. Remote/object-storage adapters, direct arr API integration and advanced storage tiering are not implied V1 commitments.

Audit existing volume/mount schemas, naming patterns, canonical file references, scanner behavior, permissions, transfer utilities and pg-boss integration before implementation. Reuse working services rather than duplicate them. Verify supported filesystem semantics, container path layouts and migration compatibility. Reconcile master todo and V1 scope with cross-module ingestion. The role taxonomy, reservation mechanics, mount identity checks and exact representation fields are proposed implementation contracts, not verified existing schemas. Record evidence against ING-16, ING-17, ING-19 and TASK-09; add backlog requirements if audit reveals gaps. No existing functionality is declared complete by this document alone.

### Managed EPUB implementation evidence

The current EPUB path reserves transfer paths durably, checkpoints temporary identity, streams and verifies bytes, finalizes without clobbering, and commits canonical/search state before optional source retirement. Independent pg-boss cleanup preserves published media after cancellation or cleanup failure. Source preservation is the default. Authorized Books processing policy may select `sourceRetirement: delete-after-publication` for future EPUB imports; ambiguous policy or an archival request retains the source.

Retirement checks current managed-storage permission, registered source references, inode identity, source observation and content integrity. A durable quarantine path and verified temporary safety link support recovery across source removal. Unconfirmed temporary files are retained for review. The managed destination must support hardlinks for finalization; data is copied across storage roots before that local finalization step.

Local Windows process-termination acceptance and migration evidence are recorded in [the ingestion backlog](todo_ingestion.md#ing-17--stage-09-storage-and-verification). Power-loss durability and network-filesystem behavior require deployment-specific validation.

Outstanding V1 storage requirements include hardlink-independent safe no-clobber finalization and validation on physical cross-device and network filesystems. The current destination-local hardlink protocol remains mandatory until an equally safe alternative is implemented and interruption-tested.

## Mount administration implementation

[Wave A](ADMINISTRATION-WAVE-A.md) implements bounded mount inventory/detail and safe registration/edit/removal. Existing mounts gain processing enablement and revisions without changing ownership or media. Disablement preserves reads and blocks new processing; referenced or deployment-configured mounts cannot be removed. Registration validates existing canonical roots and overlap and never creates a missing mount.
