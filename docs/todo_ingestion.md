# Feylore — Ingestion implementation backlog

Companion: [shared task backlog](todo_tasks.md). Wave 0 records repository evidence. Later waves track delivery against the approved architecture.

## Working rules

Resolved acceptance finding `UI1-B-AUDIO-CHAPTERS` (2026-12-15): music-metadata lost MP4 chapter tracks for media-before-metadata layout and only returned one entry for a multi-sample fast-start chapter chunk. `readMp4Chapters` now uses the FFprobe already present in the supported production runtime, with file-only protocols, external data references disabled, cancellation, timeout and output/count bounds. Real extraction verifies 22 ordered, duration-bounded chapters from eleven retained files. Existing owned metadata reprocessing refreshes technical chapter payloads on the same File/Work; personal device overrides and user metadata remain separate. Original sources and chapter manifests remain in `.acceptance/books-audiobooks/curated-audio/`. The production-browser closure covers actual reprocessing/navigation and override preservation; focused unit coverage checks malformed/oversized metadata and cancellation. See `UI-1.0-ACCEPTANCE.md` for final review status. Broader format compatibility remains ingestion-owned.

- All unchecked items require implementation or evidence of existing compliance; do not rebuild working services.
- Audit first, record code paths and tests, then close requirements individually. IDs are stable; cross-reference rather than duplicate work.
- V1 unless explicitly deferred. No destructive migration or source-file mutation without policy and verification.

## ING-00 — Audit and scope reconciliation

- [x] **ING-00.01** Inventory existing ingestion, scan, storage, metadata, aliases, naming and job services
- [x] **ING-00.02** Verify existing provider weights and user field protection
- [x] **ING-00.03** Map Work/Edition/Item and other module identities to ingestion
- [x] **ING-00.04** Reconcile older books-only automation scope with cross-module V1 plan
- [x] **ING-00.05** Inventory supported formats and actual processors per module
- [x] **ING-00.06** Record missing capabilities and migration risks
- [x] **ING-00.07** Identify existing tests and reuse fixtures
- [x] **ING-00.08** Link shared execution work to TASK-01 through TASK-07

### Repository audit

Historical Wave 0 audit at application revision `2e38da4`. The observations and decisions below describe that revision, including its former early identity creation, mutable file orchestration and missing transfer checkpoints. Those boundaries have since been replaced by durable ten-stage execution and final transactional publication. Current verified implementation and remaining gaps are in [foundation reconciliation](INGESTION-CROSS-MODULE.md#foundation-reconciliation-and-storage-independence).

#### Historical execution and ownership

| Path                          | Observed behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Implementation decision                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upload and watch              | Multipart POST checks ingest-write permission, count and size, buffers each file, writes staging and reconciles per file. Default count is 20. Chokidar scans on startup, debounces add/change and waits for write stability, then reads the whole file for SHA-256. [Routes](../src/server/http/ingest-routes.ts), [config](../src/server/config.ts), [watcher](../src/server/modules/ingest/watcher.ts)                                                                                                                                                                                                                                                         | Reuse transports. Stream to owned staging, use the configured browser-only soft limit (default 10), reconcile periodically and assign an owner to watched batches. Bound memory and close discovery independently of execution.                                                                                            |
| Discovery and dispatch        | Source identity is upload ID + relative path or root ID + relative path. A unique index backs a select-then-insert. Failed/review/unsupported items suppress even changed observations. Submission and direct pg-boss send are separate writes. Upload selects the default Books library. [Item service](../src/server/modules/ingest/item-service.ts), [ingest service](../src/server/modules/ingest/service.ts)                                                                                                                                                                                                                                                 | Retain the item ID. Handle competing discoveries, overlapping roots, changed failed inputs and missing dispatch. Resolve destination from actual format, profile and mount.                                                                                                                                                |
| Execution                     | Worker claims the item, checks existence and nonzero size, upserts a source File, routes on extension/MIME/hints, checks domain checksum duplicates, identifies, then creates Work and Representation. Books can create user membership here. Metadata resolution indexes the book before organization. Optional normalization precedes organize. Completion records destination and cleans empty upload staging. Exceptions become terminal item outcomes. [Pipeline](../src/server/modules/ingest/pipeline.ts), [Books registration](../src/server/modules/books/service.ts), [metadata resolution](../src/server/modules/metadata/book-metadata-resolution.ts) | Replace this ordering. Extract evidence before matching. Delay canonical writes, membership and indexing intent until the verified publication transaction. Require an authorized membership owner for watched publication.                                                                                                |
| Storage commit                | Same-location rename precedes checksum verification. Across locations, the helper copies to the final name, checks size, computes a destination hash but does not compare it with the source hash, then deletes the source. Both organizer paths retire before updating or relinking the File. Direct filesystem copy bypasses the adapter's write guard. [Lifecycle](../src/server/modules/ingest/file-lifecycle.ts), [Books organizer](../src/server/modules/ingest/processors/books.ts), [shared organizer](../src/server/modules/ingest/processors/processing-organize.ts)                                                                                    | Replace both transfer paths with one Storage-owned reservation, temporary artifact, verification and no-clobber finalization protocol. Core rechecks permissions and source identity after durable Stage 10 commit. Keep cleanup failures retryable independently.                                                         |
| Scan and manual association   | Library scan schedules `library.scan`, walks storage, upserts Files and marks unseen paths missing. Separate `library.associate` tries Books, Audiobooks, Movies and Music in sequence. Manual module import routes also call domain services. [Job handlers](../src/server/modules/jobs/service.ts), [module routes](../src/server/http/routes.ts), [TV routes](../src/server/http/tv-routes.ts)                                                                                                                                                                                                                                                                 | Reuse in-place scan and domain identity services. Share classification and registration primitives. Keep scan free of managed moves and ingest items.                                                                                                                                                                      |
| Naming, policy and conversion | Earlier inventory found module settings/templates and a source-rewriting EPUB normalizer. The latter was removed; see [current conversion](PUBLICATION-CONVERSION.md). [Policies](../src/server/modules/processing/policy-service.ts), [resolver](../src/server/modules/processing/policy-resolver.ts), [templates](../src/shared/processing-templates.ts), [destination](../src/server/modules/processing/destination-resolver.ts) | Versioned effective policies, verified Storyteller/Foliate converters, owned derivatives and conformance checks now replace the former normalizer. Enhancement remains separate work. |

#### Module and format matrix

The [five processor registrations](../src/server/modules/ingest/service.ts) and [router](../src/server/modules/ingest/domain-router.ts) establish detection. The matrix follows identification into domain registration, including the [shared format mapper](../src/shared/subject.ts). A detector match alone is insufficient to advertise support.

| Module                           | Detected inputs                                                 | Identity, grouping and actual processing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Books and comics                 | EPUB, PDF, CBZ, CBR, MOBI, AZW3                                 | Book Work → Expression → Manifestation, with a Representation linked to Files. All six pass the Books format guard. EPUB has OPF and cover extraction. The other formats have filename fallback. CBZ/CBR select comics policy. AZW maps to AZW3 downstream but is absent from the detector extension list. No book/audio companion assembly. [Books processor](../src/server/modules/ingest/processors/books.ts)                                                                                                                                           |
| Audiobooks                       | M4B, MP3, M4A, FLAC, OGG, OPUS, AAC, WAV                        | Separate audiobook Work and multi-file Representation. M4B routes strongly. Shared audio needs domain disambiguation. MP3/M4A/FLAC/OGG/M4B map to accepted `audio`; OPUS/AAC/WAV map to rejected `other`. Tags supply metadata. Sibling linking searches already-indexed files by directory prefix (can include descendants) and orders siblings by disc, track, filename. No durable group or completeness check. [Shared processor](../src/server/modules/ingest/processors/audio-input.ts), [format guard](../src/server/modules/audiobooks/service.ts) |
| Music                            | MP3, M4A, FLAC, OGG, OPUS, AAC, WAV                             | Artist/album/track identities, track representation, album ID on ingest item. Tag-driven per-file album association. First four pass the audio guard, final three map to rejected `other`. M4B is explicitly excluded. No bounded album arrival group. [Transactional Music publication](../src/server/modules/music/ingestion.ts), [registration](../src/server/modules/music/service.ts)                                                                                                                                                                 |
| Movies                           | MP4, MKV, WEBM, MOV, AVI                                        | Movie Work and Representation. Filename/year and embedded tags are implemented. Normal path passes inferred `other` to the movie format guard, which rejects it. No multipart assembly. [Video capability](../src/server/modules/ingest/processors/video-input.ts), [guard](../src/server/modules/movies/service.ts)                                                                                                                                                                                                                                       |
| Television                       | Same video extensions, plus the service's generic `video` token | Show → season → episode, with WEM and representation for the episode. Uses TV path parsing and one-file import. Same inferred-format rejection. Checksum lookup returns null and metadata resolution returns the existing title. [Transactional video publication](../src/server/modules/ingest/video-publication.ts), [import guard](../src/server/modules/tv/service.ts)                                                                                                                                                                                 |
| Podcasts, Live TV, TTRPG, Photos | No dedicated managed-ingest registration                        | Podcast feeds/enclosures have separate jobs and episode identities. Live TV sources and TTRPG library context have no processor in this router. PDF detection alone establishes no TTRPG identity. Photos remain V2.                                                                                                                                                                                                                                                                                                                                       |

“Edition” in policy and metadata needs a concrete Expression/Manifestation target according to field semantics. An ingestion item tracks work in progress. User holdings, library membership, Representation and physical File each have separate identity. A checksum identifies bytes and supplies duplicate evidence. Matching a Work or an edition needs separate evidence. Reuse the existing relations and preserve sibling representations on file removal. [Database schema](../src/server/db/schema.ts)

#### Metadata and processor contracts

- **Ordering and weighting (updated after provider pluginization).** Provider enablement/configuration and module/field policies remain persisted. Shared reconciliation now supports normalized consensus, numeric provider weights, per-field priority/union and deterministic ties, with one contribution per declared upstream. Source order remains the priority strategy and tie breaker. The durable ingestion profile defaults to embedded-only; effective local/cache/remote/deferred policies now connect the shared candidate cache and datasets through stage 05. See [automatic enrichment](METADATA-ENRICHMENT.md). See [current provider implementation and limits](METADATA-PROVIDERS.md). [Policy](../src/server/modules/metadata/policy.ts), [merge](../src/server/modules/metadata/merge.ts), [settings contract](../src/shared/metadata-settings.ts)
- **Local extraction and protection.** Books collects OPF and filename evidence but also calls enabled providers during ingest. OPF errors fall back to filename. Require explicit embedded-only eligibility and a separate container-validation gate. Overrides are keyed by subject and field. Book canonical writes support lock/unlock and skip protected fields. The book resolver sends title, subtitle, description, authors and genres through this canonical merge. Identifiers, language and cover take additional paths. Audio and album merges consult overrides. Movie resolution applies tags directly and passes an empty protection set to formatting. JSON-null intentional clears and stale protection snapshots now have database-backed tests. Atomic edit/refresh serialization and uniform protection of every module-specific field remain acceptance work. [Canonical writes](../src/server/modules/metadata/canonical.ts), [provider service](../src/server/modules/metadata/service.ts), [movie resolver](../src/server/modules/metadata/movie-metadata-resolution.ts)
- **Aliases and provenance.** Reuse vocabulary terms, normalized aliases, suggestions and language normalization from the formatting service. Extractor/provider records, file technical metadata and field provenance already exist. Apply normalization before comparing candidates. Preserve source values and record policy/processor versions. Provider pluginization now stamps upstream/version evidence and persists field decision records. Shared response cache, provider controls, activated dataset indexes and canonical-subject deferred enrichment now use the existing metadata/task services; see METADATA-PROVIDERS.md, METADATA-DATASETS.md and METADATA-ENRICHMENT.md. [Formatting](../src/server/modules/metadata/formatting.ts), [ingest formatting](../src/server/modules/metadata/apply-ingest-formatting.ts), [schema](../src/server/db/schema.ts)
- **Processor boundary.** The domain interface bundles detection, identity creation, metadata, optional normalize and organization around a mutable context and concrete services. Metadata already has a versioned registration and descriptor model. Playback's separate processor registry serves `media.process`. Reuse domain logic and provider adapters behind versioned stage operations. Replace constructor ordering with validated routing, declared formats, operation inputs/outputs, before/primary/after hooks, permissions, resource needs and cancellation. Keep storage verification, publication and authorization in core. V1 needs bundled registrations only. [Ingest interface](../src/server/modules/ingest/domain-processor.ts), [provider contract](../src/shared/metadata-contract/index.ts), [provider bootstrap](../src/server/modules/metadata/bootstrap.ts), [media handler](../src/server/modules/jobs/handlers/media-process.ts)

The current module policies are a JSON record in `system_settings`. The processing summary derives conversion availability from the module ID, and the Books read-along branch appends a log string without dispatching enhancement. Browser upload displays server limits but submits the entire selection without checking its count. Use registered availability and server-resolved policies as the source for redesign work. [Policy service](../src/server/modules/processing/policy-service.ts), [Books processor](../src/server/modules/ingest/processors/books.ts), [upload panel](../src/web/components/ingest/UploadPanel.tsx)

#### Execution, administration and recovery

The [worker](../src/server/worker.ts) starts pg-boss, registers handlers, requeues incomplete imports and starts watchers and process-local podcast, club and challenge sweeps. Readiness probes the database. Shutdown stops sweeps, watcher, boss and pool. Static job types drive queue creation and explicit `boss.work` handlers. Normal enqueue inserts `job_runs`, sends, then attaches the boss ID. Manual retry creates another run for a failed/cancelled task key. Ingestion sends directly, omitting that run history. Its handler returns normally after the pipeline records failure, so delivery success cannot establish import success. [Job service](../src/server/modules/jobs/service.ts), [retry and task aggregation](../src/server/modules/jobs/task-summary.ts)

Claims read then update by ID without a conditional lease predicate. Cancellation signals are process-local. Recovery resets incomplete rows to queued without inspecting verified artifacts, prior publication or completed operations. A fresh claim can survive requeue and prevent the replacement worker from claiming. History consists of item JSON stage logs, progress, job excerpts/errors and task-key summaries. No shared persisted cron registry, resource admission, heartbeat/fencing protocol or correlated stage-attempt log was found. Reuse pg-boss and application history. Replace raw ingest sends and startup replay with bounded, idempotent dispatch and checkpoint reconciliation. [Claims and retry](../src/server/modules/ingest/item-service.ts), [startup recovery](../src/server/modules/ingest/recovery.ts)

Administration already reads processing settings, storage/ingest roots, provider/source ordering and task history. Ingest Activity projects item state. Root CRUD reloads the watcher on its local service instance, while the worker owns the active watcher. Verify propagation across processes. The redesign now exposes versioned capability/availability and effective-policy previews; authorized task/item projections remain broader work. Storage owns mount permissions, Metadata owns provider settings and Operations owns controls. [Processing routes](../src/server/http/processing-routes.ts), [pipeline page](../src/web/app/pages/admin/AdminPipelinePage.tsx), [storage page](../src/web/app/pages/admin/AdminStoragePage.tsx), [metadata settings](../src/web/app/pages/admin/metadata/useMetadataModuleSettings.ts), [jobs page](../src/web/app/pages/admin/AdminJobsPage.tsx), [activity](../src/web/app/pages/IngestActivityPage.tsx)

#### Proposed Wave 1 sequence and acceptance

| Order and dependency                                                    | Owning code and schema work                                                                                                                                                                                                                                                                                      | Acceptance before advancing                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Shared execution foundation (TASK-01, 02, 03, 05, 07)                | In `src/shared`, jobs, worker and Drizzle, register versioned task definitions. Extend `job_runs` with durable dispatch, correlation, idempotency and fenced lease ownership. Bound concurrent ingest work, classify retries and record redacted outcomes.                                                       | Competing workers and repeated delivery produce one effective operation. Lost sends recover. Process death expires a claim. Cancellation and capacity limits work across processes.                                                                                            |
| 2. Processor contracts (ING-05, depends on task definitions)            | Register the ten fixed stage IDs and typed operations. Wrap bundled EPUB OPF extraction and existing naming logic. Declare versions, inputs, permissions and availability for policy resolution.                                                                                                                 | Reject incompatible versions, ambiguous primaries and invalid hook order. A built-in and test replacement pass the same contract. Core gates always run.                                                                                                                       |
| 3. Durable intake and state (ING-01–03, depends on 1 and stage IDs)     | Extend `ingest_items` in `src/server/db/schema.ts` and new Drizzle migrations. Model batch/owner, group membership, attempts, artifact evidence, transfer reservation, publication intent and independent outcomes. Index eligible work and enforce unique operation keys. Integrate upload and watch producers. | A fresh database accepts a streamed upload and watched arrival. Repeated discovery yields one item per observation. Ordinary scan creates none. Restart preserves IDs, completed attempts and retained source.                                                                 |
| 4. Effective policy (ING-04, depends on registry and durable snapshots) | Extend shared processing contracts, server policy resolver and storage routing. Resolve instance → module → prioritized file type → permitted mount override → authorized import override. Persist immutable selection and versions. Core rechecks live permissions/limits.                                      | Preview and execution agree. Policy edits affect future imports. Missing capability, ambiguous destination or revoked write access blocks safely. Embedded-only EPUB makes zero outbound calls even with providers enabled.                                                    |
| 5. EPUB stages 01–08 (ING-06–10, 14–16)                                 | Record discovery/owner (01), validate actual EPUB/container and route (02), extract OPF evidence (03), resolve identity/duplicates or review (04), reconcile protected fields and provenance (05), record policy skips for conversion and enhancement (06/07), render and reserve the managed destination (08).  | A known EPUB preserves its bytes and OPF title/creator. Invalid containers fail before publication. Replays preserve identities. No converter, enhancer or credentials are required.                                                                                           |
| 6. Storage and publication (ING-17/18/21)                               | Stage 09 writes an owned temporary artifact, verifies and finalizes without clobber. Stage 10 commits Work/WEM, File/Representation links, authorized membership and publication/index intent together. Revalidate before authorized retirement. Settle batch/report cleanup separately.                         | Inject interruption before/after finalization, database commit and retirement. Resume from evidence, publish once, preserve a changed source, survive disk-full/collision/read-only failures and retain unrelated representations. A user can find and open the verified EPUB. |
| 7. Operations integration (TASK-04, 06, 07)                             | Use shared scheduling for periodic missed-discovery/dispatch reconciliation. Expose correlated status, reasons and safe controls to Operations/Activity via shared API contracts. Full cron editor, maintenance calendar and redesign are independent of the first successful import.                            | Run both intake routes through a real pg-boss worker after restart. Assert ten recorded outcomes, two policy skips, one searchable membership, redacted diagnostics and correct authorization for a second user.                                                               |

**Decisions still needed.** Configure a watched mount's publication owner and destination before using it for the milestone. Decide which matching evidence can attach an EPUB to an existing edition and when ambiguous evidence requires review. Prove no-clobber finalization on supported filesystems. External datasets, provider weights and grouped-media heuristics can be resolved after embedded EPUB. Storyteller integration and licensing are recorded in [publication conversion](PUBLICATION-CONVERSION.md). Pre-V1 permits replacing routes, config and intermediate state without compatibility shims. Apply new migrations and protect real media and canonical records during cutover.

#### Test and fixture evidence

| Reuse                                                                                                                                                                                                                                                                                                                                                                               | What the current evidence covers                                                                                                                                                                        | Missing acceptance                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [EPUB builder](../tests/fixtures/epub/build-minimal-epub.ts), [OPF extractor](../tests/epub-opf-extractor.test.ts), [merge](../tests/metadata-merge.test.ts), [canonical metadata](../tests/metadata-canonical.test.ts), [formatting](../tests/metadata-formatting-service.test.ts)                                                                                                 | Generated OPF inputs, plain/TOC/overlay fixtures, precedence, overrides and vocabulary behavior                                                                                                         | Malformed archive rejection, committed protection under concurrent edits, embedded-only with providers enabled, durable evidence across restart                                                                                        |
| [Ingest setup](../tests/helpers/ingest-setup.ts), [pipeline](../tests/ingest-pipeline.test.ts), [upload](../tests/ingest-upload.test.ts), [filesystem](../tests/ingest-filesystem.test.ts), [scan](../tests/ingest-library-scan.test.ts), [duplicates](../tests/ingest-duplicate.test.ts), [failure](../tests/ingest-failure.test.ts), [recovery](../tests/ingest-recovery.test.ts) | Temporary roots and database-backed application. Pipeline tests invoke processing directly; recovery asserts requeue with a mock callback. Helper reads DATABASE_URL and can skip when migration fails. | Isolated PostgreSQL, separate worker process, crash injection and redelivery at each irreversible boundary. Test concurrent identical destination names and changed sources. Avoid racing direct invocation with registered consumers. |
| [Templates](../tests/processing-templates.test.ts), [path safety](../tests/path-security.test.ts), [movie ingest](../tests/movies-ingest.test.ts), [music ingest](../tests/music-ingest.test.ts), [audiobook import](../tests/audiobooks-import.test.ts), [TV heuristics](../tests/tv-import-heuristics.test.ts)                                                                    | Naming and domain-specific fixtures suitable for classifier/registration cases                                                                                                                          | Exercise actual format mapper and domain guard together, group arrivals out of order, reject unrelated siblings, preserve external media                                                                                               |
| [Task keys](../tests/task-key.test.ts), [job handlers](../tests/jobs-handlers.test.ts), [admin storage/jobs](../tests/admin-storage-jobs.test.ts)                                                                                                                                                                                                                                   | Task grouping, current handlers and admin API                                                                                                                                                           | Transactional dispatch, worker fencing, bounded retries, permission-scoped progress, independent cleanup and recovery after queue history expiry                                                                                       |

Wave 0 ran `pnpm vitest run tests/metadata-merge.test.ts tests/epub-opf-extractor.test.ts tests/processing-templates.test.ts tests/task-key.test.ts`. All 28 tests passed across four files. Database-backed tests, worker restart, storage fault injection and full-suite validation were outside this static audit. The Windows file-lock failure reported in [todo.md](todo.md) remains unreproduced here.

## ING-01 — Durable state and migrations

Migration 0058 and the [state service](../src/server/modules/ingest/state-service.ts) persist batches, group membership, independent item states, immutable policy snapshots, stage implementation provenance, artifacts and transfer/publication intents. Shared execution-aware database access fences stage writes. Identification, metadata and organization now record real attempts in worker execution. Startup marks abandoned attempts blocked without removing completed checkpoints.

Drizzle now represents all new tables, item state checks and query indexes. Uploads share the upload-ID batch, watched arrivals receive bounded single-item batches, and dispatch snapshots the current policy. Intent reservations and transitions reject conflicting replays. Four PostgreSQL persistence tests passed after correcting JSON evidence comparison. Six real-worker execution tests passed, including a committed ingestion checkpoint surviving worker termination and restart, and stale-worker write rejection. The real-worker filesystem tests passed.

The EPUB orchestrator records all ten stages. Transfer/publication reconciliation and independent cleanup now have worker-termination evidence below. Books, Audio/Music, Movies/TV and local Podcasts/TTRPG now use these records in production execution; reporting/history retention surfaces remain partial.

Intake originals are retained by default. Explicit EPUB source retirement is available only after verified transactional publication through the protocol in ING-17 below. Ingest-time normalization and archival remain disabled, and retained intake originals remain excluded from metadata writeback. Failed registration reuses the verified destination on retry.

Migration 0057 requires old workers stopped during cutover. Existing active jobs become blocked and in-progress imports require review. Queued imports receive new tracked dispatch. Completed history is retained.

Reconciled after `640fdb9`: [foundation evidence](INGESTION-CROSS-MODULE.md#foundation-reconciliation-and-storage-independence) maps persistence, execution and cross-module services to acceptance tests. Unchecked cutover, retention and access/reporting surfaces remain separate requirements.

- [x] **ING-01.01** Reuse authoritative ingest_items; audit schema before adding tables
- [x] **ING-01.02** Represent batches independently of items and jobs
- [x] **ING-01.03** Persist stage attempts, processor versions, effective policy and outcome
      All adopted module publishers run the fixed ten stages with source/policy fingerprints and processor versions; see cross-module evidence.
- [x] **ING-01.04** Track artifacts, source identity, destination and verification state
- [x] **ING-01.05** Represent grouped inputs and relationships
      Migrations 0062-0063, explicit owned group declarations, ordered roles, per-member checkpoints/artifacts, append-only late arrivals and coordinated/incremental publication are implemented. See [grouped Audio/Music evidence](INGESTION-CROSS-MODULE.md#grouped-audiobooks-and-music).
- [x] **ING-01.06** Persist checkpoints and retry eligibility
- [x] **ING-01.07** Separate publication, ingestion and enrichment status
- [x] **ING-01.08** Use nullable content hashes
- [x] **ING-01.09** Add indexes for batch, state, eligibility and module queries
- [ ] **ING-01.10** Verify pre-V1 cutover on isolated storage and databases, preserving media and canonical records
- [ ] **ING-01.11** Define retention and access controls

**Acceptance:** Restart preserves item identity, completed stages and published records.

## ING-02 — Execution integration

The shared worker now executes all ten fixed stages across adopted modules with durable attempts. Source and policy fingerprints gate checkpoint reuse. Completed extraction is reused after process termination. A changed source before transfer blocks old results and executes fresh stages. Changes after reservation require review. Storage checkpoints are reverified before publication. Canonical Book/WEM/File/Representation records, authors, membership when an intake owner exists, search content and publication state commit together.

Transfer uses a durably reserved temporary path, inode identity, streaming copy, checksum verification and no-clobber finalization within the managed destination. Filesystems without hardlink support now use the owned exclusive-copy fallback described in ING-17. EPUB recovery covers actual transfer/publication interruptions and independent cleanup. Bounded EPUB archive processing, watched ownership and owner-scoped duplicate matching are implemented below. Full canonical field provenance, broader format coverage and generalized matching remain open.

Ingestion uses durable job runs and the shared pg-boss registry. Dispatch and ownership have operation keys, leases and database fencing. Canonical identity is created only after verified storage; durable stage and filesystem checkpoints support recovery.

The former Wave 1C prerequisites are implemented. Remaining execution work is processor-specific resource admission, configurable disk admission and broader task/report contracts; do not rebuild the durable orchestrator.

- [x] **ING-02.01** Use shared task registry and pg-boss execution from TASK-01–07
- [x] **ING-02.02** Enqueue bounded units rather than one giant transaction
- [x] **ING-02.03** Keep application state authoritative over queue history
- [x] **ING-02.04** Implement idempotency keys and execution leases
      Shared leases fence checkpoint and publication commits. Real-worker restart tests verify checkpoint reuse and changed-input invalidation.
- [x] **ING-02.05** Support safe cancellation and checkpoint recovery
- [x] **ING-02.06** Apply global and processor-specific resource limits
- [x] **ING-02.07** Prioritize interactive work without starving bulk
- [x] **ING-02.08** Avoid loading whole batches into memory
- [x] **ING-02.09** Snapshot effective processing policy; enforce live safety limits

**Acceptance:** A worker crash does not duplicate library records or restart completed work.

## ING-03 — Intake and discovery

- [x] **ING-03.01** Default browser upload soft limit to 10 files, administrator configurable
- [x] **ING-03.02** Apply browser limit consistently in UI and server; provide clear feedback
- [x] **ING-03.03** Do not apply browser count limit to watched mounts, scans or reprocessing
- [x] **ING-03.04** Stream uploads to staging with quotas and authorization
- [x] **ING-03.05** Detect stable files before processing
- [x] **ING-03.06** Reconcile missed filesystem events on startup and periodically
- [x] **ING-03.07** Prevent overlapping mount duplicate discovery
- [x] **ING-03.08** Group arrivals into bounded logical batches
- [x] **ING-03.09** Recognize multipart and companion files
      Bounded module-specific inference now uses existing durable groups, explicit declaration precedence, embedded album/episode identity, numbered parts/discs and named companions. Ambiguous associations require review. See [automatic grouping evidence](INGESTION-CROSS-MODULE.md#automatic-grouping).
      Final isolated PostgreSQL/real-worker validation passed 24 automatic-grouping and 54 intake-safety cases, plus 14 policy/storage API cases; the separate storage/artwork/state rerun passed 46. No failures/skips in either final command. Source retention remains the default.
- [x] **ING-03.10** Keep ordinary library scans distinct from managed ingestion records
- [x] **ING-03.11** Avoid repeated discovery of unchanged failed files

**Acceptance:** Browser and mount intake share processing contracts but retain distinct ownership and limits.

EPUB intake implementation: [service](../src/server/modules/ingest/service.ts), [watcher](../src/server/modules/ingest/watcher.ts), [authorization](../src/server/modules/ingest/intake-authorization.ts), [streaming route](../src/server/http/ingest-routes.ts), and [acceptance fixtures](../tests/ingestion-intake-safety.test.ts). Migration 0060 adds explicit watched ownership. Unconfigured roots do not discover; enabled roots require an active import-authorized owner and an enabled authorized destination. External/read-only arrivals reference the same library mount, with separately authorized managed derivatives. Publication checks these bindings again under shared database locks. New overlapping roots are rejected, while existing overlaps use canonical path/content observation uniqueness and reject conflicting ownership. Stable observations compare inode, size, mtime and ctime across a configurable interval and streamed hash; unchanged successes or failures reuse their item/dispatch. Changed content creates a new durable observation without mutating earlier published history. Startup and periodic walks stream directory entries and bound event queues to 1000 paths. Browser count/byte limits affect multipart intake only. Upload filenames never determine storage paths. Earlier accepted parts remain durable if a later part is rejected. Grouped companions now use the existing explicit or inferred durable groups; larger watched batch windows remain open.

Verification: `pnpm vitest run tests/ingestion-intake-safety.test.ts tests/job-execution.test.ts tests/ingest-filesystem.test.ts tests/ingestion-state.test.ts tests/processing-policy-api.test.ts tests/path-security.test.ts` passed all 60 tests across six files without skips against isolated PostgreSQL. The 25 new cases use real pg-boss worker processes and filesystem fixtures for ownership, stable/changed observations, missed events, overlap reconciliation, concurrent duplicates, distinct editions/representations, user metadata protection, matching policies, unknown classification, unsafe ZIP entries, dishonest expansion declarations, and termination during extraction/cleanup. Browser staging resolves the configured application root instead of the first managed mount. Unknown creation ownership remains retained with explicit review evidence. A changed queued watched observation is blocked while the new observation can publish. Fresh migration and a populated 0059-to-0060 upgrade preserved records, left existing watched ownership unassigned, created recovery indexes and repeated idempotently. Type checking, scoped ESLint and whitespace checks passed; the full repository suite and browser visual checks were not run.

Integration regressions resolved: JSONB key ordering no longer changes checkpoint dependency hashes; duplicate cleanup dispatch uses explicit UUID/text casts; task completion preserves explicit rejection/review reasons and settles independent execution state; multipart count-limit stream closure produces a client error and removes the partial file. Tests await rejection cleanup settlement before asserting zero confirmed artifacts. These fixes retain strict ownership, no-clobber and integrity assertions.

The final separate `pnpm vitest run tests/ingestion-transfer-recovery.test.ts` passed all 20 cases without skips on another fresh isolated PostgreSQL database. Together the final runs cover 80 targeted tests, including actual worker termination before/after transfer finalization, during/after publication, and before/after source removal. No technical blockers remain for the managed EPUB foundation. Remaining V1 work includes broader format/identifier coverage, companion groups, general external no-hash storage, standalone archive import, hardlink-independent safe finalization, and physical/network-filesystem and power-loss validation.

## ING-04 — Profiles and effective policies

- [x] **ING-04.01** Create reusable named profiles primarily targeting file types
- [x] **ING-04.02** Support module and mount routing conditions
- [x] **ING-04.03** Resolve multiple matches by explicit deterministic priority
- [x] **ING-04.04** Allow mount assignments and authorized import overrides
- [ ] **ING-04.05** Include stage enablement, implementations and hook ordering
- [ ] **ING-04.06** Include metadata strategy, providers and writeback
- [ ] **ING-04.07** Include conversion, enhancement, hashing and duplicate policy
- [ ] **ING-04.08** Include original retention, naming pattern and destination routing (profile-level naming and routing remain open; Quick Import per-file destination selection is implemented separately)
- [ ] **ING-04.09** Include failure, review and notification policy
- [ ] **ING-04.10** Validate profile against mount permissions (save checks named mounts and preview reports constraints; broader live permission coverage remains)
- [x] **ING-04.11** Persist effective policy snapshot
- [x] **ING-04.12** Support clone, versioned import/export and preview

**Profile foundation evidence (2026-12-05):** `ingestion.profiles.v1` validates named profile versions, module/file type/mount eligibility and deterministic priority, and snapshots the selected version with effective processing and enrichment at intake. Uploads permit an authorized, validated batch override. Backend previews expose inheritance and mount warnings; tests in `administration-configuration.test.ts`, `processing-policy-api.test.ts` and `ingestion-profile-snapshot.test.ts` cover ordering, revision conflict, authorization and worker snapshot persistence. Wave A supersedes the absence of stage/hook/profile controls. Profile-owned effective overrides are implemented; acceptance remains scoped to supported processors and live authority. Existing EPUB conversion failure and managed source retirement are exposed within their implemented limits.

**Acceptance:** EPUB, PDF and comics can have different policies without changing code.

## ING-05 — Plugin-native architecture

Bundled publication/audio/video/companion extractors and naming execute through the capability registry inside the durable ten-stage loop. The core owns authorization, archive limits, artifacts, checkpoint fencing, transfer verification and final publication. Descriptor/operation schemas, ordered hooks, version provenance and independent contract tests exist. Fully typed payload contracts for every stage and comprehensive resource/dependency declarations remain partial. Wave A supplies administrator stage selections; shared Tasks supplies configured processor admission, and [Wave C](ADMINISTRATION-WAVE-C.md) supplies bundled discovery/lifecycle and live availability checks. Runtime executable installation remains out of V1 scope. See [verified foundation evidence](INGESTION-CROSS-MODULE.md#foundation-reconciliation-and-storage-independence).

- [ ] **ING-05.01** Define fixed ten-stage registry with typed versioned contracts
- [x] **ING-05.02** Register built-in processors through same capability registry as adapters
- [x] **ING-05.03** Keep processors self-contained with owned dependencies and tests
- [x] **ING-05.04** Declare supported formats, modules, inputs, outputs and hook positions
- [ ] **ING-05.05** Declare resource requirements, permissions and cancellation behavior
- [x] **ING-05.06** Support multiple ordered before and after hooks
- [x] **ING-05.07** Allow one primary or replacement per operation and route
- [x] **ING-05.08** Validate ordering, dependencies and incompatible capabilities
- [ ] **ING-05.09** Expose clear Before, Primary/Replacement and After tags
- [x] **ING-05.10** Allow one plugin to register multiple independent capabilities
- [x] **ING-05.11** Record implementation version and configuration provenance
      All adopted modules record selected implementation/contract/configuration versions and effective-policy fingerprints in durable attempts.
- [x] **ING-05.12** Keep orchestrator independent of converter/provider packages
- [x] **ING-05.13** Enforce core permission, persistence, integrity and publication outside replaceable code
- [x] **ING-05.14** Allow independent processor contract tests
- [x] **ING-05.15** Defer arbitrary external executable loading to V2

**Acceptance:** Swap a converter using profile configuration without changing orchestrator code.

## ING-06 — Stage 01: Discovery and intake

- [ ] **ING-06.01** Register intake implementations for supported sources
- [x] **ING-06.02** Create durable item or group records
- [x] **ING-06.03** Capture source mount and ownership policy
- [x] **ING-06.04** Validate source accessibility and stability
- [x] **ING-06.05** Resolve initial profile and batch association
- [x] **ING-06.06** Report intake rejection without deleting sources

**Acceptance:** Repeated discovery is idempotent and incomplete copies are not processed.

## ING-07 — Stage 02: Validation and classification

- [x] **ING-07.01** Inspect actual file signatures and extension
- [x] **ING-07.02** Reject unsafe paths, symlinks escaping allowed roots and unsafe archives
- [ ] **ING-07.03** Classify module and representation
- [ ] **ING-07.04** Identify unsupported or ambiguous formats
- [x] **ING-07.05** Route unknown classification to review
- [ ] **ING-07.06** Apply format-specific size and safety limits
      EPUB/ZIP, RAR/7Z transport and CBZ/CBR/CB7 publication inspection enforce compressed/expanded bytes, entry count, path depth, CRC and owned temporary reservations. Native decoders have CPU/memory/time limits; broader non-archive format conformance remains open.
- [ ] **ING-07.07** Skip inapplicable stages explicitly

**Acceptance:** Mixed inputs route correctly; invalid files remain safely staged.

The managed ten-stage path accepts EPUB, PDF, CBZ and bounded Palm/MOBI containers (MOBI/AZW3). [Publication inspection](../src/server/modules/ingest/publication-formats.ts) checks PDF header/trailer and Palm record/header bounds; these are classification checks, not full renderer/conformance certification. CBR/CB7 now use the shared bounded native reader; missing/outdated reader or process-limit support records `capability_unavailable`. See [archive capability evidence](INGESTION-CROSS-MODULE.md#approved-archive-capabilities). [Archive safety](../src/server/modules/ingest/archive.ts) inspects a bounded ZIP central directory before creating output, rejects traversal/alias paths, unsafe platform names, links, encryption, ZIP64 and nested containers, and validates local-header names against central entries. Streaming inflation enforces actual byte counts and CRC, including dishonest expanded-size declarations. CBZ entries are verified incrementally without extracted page files. XML documents have an 8MiB bound and reject DTD/entity declarations. Configurable compressed/expanded bytes, entry counts and path depth constrain execution; archive nesting is limited to zero. Durable shared temporary reservations serialize admission across workers. Every extracted output file/directory records ownership, producer attempt, inode and verification evidence; completed stage checkpoints reference artifact IDs. Recovery deletes only confirmed owned inodes and retains unconfirmed creations for review. Originals follow the existing effective retention policy, preserving by default. Unknown classification records review; known unsupported formats stop before extraction. Standalone ZIP/RAR/7Z transport archives now create artifact-backed child items through the same ten stages; they never publish archive Works.

Library scanning bypasses ingestion staging namespaces and skips active unpublished destination reservations. It neither creates ingestion items nor pre-registers a pipeline-owned destination File. Naming rejects reserved staging destinations.

## ING-08 — Stage 03: Extraction

- [ ] **ING-08.01** Register format-specific extractors
- [ ] **ING-08.02** Extract embedded metadata and identifiers
- [ ] **ING-08.03** Extract technical properties and relevant artwork
      Audio/Music registered tag extraction now preserves chapter timings and bounded embedded artwork. Artwork uses the same durable companion pipeline, respects protected covers, and is interruption-tested. Ogg/Opus picture decoding and broader container fixtures remain open. See [artwork evidence](INGESTION-CROSS-MODULE.md#embedded-audiomusic-artwork-and-playback).
- [x] **ING-08.04** Support grouped album, audiobook and companion-file inputs
      Shared ten-stage workers publish declared audiobooks as one ordered Representation and Music as canonical albums/discs/tracks, with artwork and sidecar members.
- [x] **ING-08.05** Bound archive extraction and temporary storage
      EPUB and standalone ZIP/RAR/7Z use the existing owned, CRC/SHA-verified extractor with live quotas. Derived items protect extraction sources until publication. Official native 7-Zip readers cover RAR/7Z and CBR/CB7 under process resource limits; sources remain retained by default. See [approved archive capability evidence](INGESTION-CROSS-MODULE.md#approved-archive-capabilities).
      EPUB resources are streamed into durable owned artifacts with size/CRC checks; interrupted confirmed files are cleaned by inode, unconfirmed creations are retained for review. CBZ entries are verified without page extraction, with bounded ComicInfo parsing. RAR/7Z transport and CBR/CB7 are now integrated with the same ownership/recovery services. Encrypted/multivolume and unsupported containers remain explicit rejections.
      Approved archive acceptance passed 42 native PostgreSQL/real-worker cases, 87 existing archive/intake/grouping cases and seven format/capability contract cases without failures/skips. Actual reader packaging and process limits passed Windows x64 and Linux amd64/arm64 container checks (ARM emulated). See [archive capability evidence and limits](INGESTION-CROSS-MODULE.md#approved-archive-capabilities).
- [ ] **ING-08.06** Record raw values and provenance
- [ ] **ING-08.07** Distinguish missing metadata from extractor failure

**Acceptance:** Extraction can run independently and produces typed artifacts.

## ING-09 — Stage 04: Identification and matching

- [ ] **ING-09.01** Resolve work, edition and item or module-equivalent identity
- [ ] **ING-09.02** Use validated identifiers and normalized matching
- [x] **ING-09.03** Distinguish exact duplicate from probable identity match
- [ ] **ING-09.04** Support full, on-demand and disabled hashing
- [ ] **ING-09.05** Use path, size, mtime and external IDs where hashes disabled
- [x] **ING-09.06** Do not claim exact content equivalence without evidence
- [x] **ING-09.07** Avoid merging incompatible editions
- [x] **ING-09.08** Support configurable duplicate handling and review
- [x] **ING-09.09** Reuse existing canonical records and preserve user history

EPUB matching uses [owner-scoped identity evidence](../src/server/modules/ingest/identity.ts) and the existing WEM/Representation/File/membership model. Validated ISBN-10/13 values normalize to ISBN-13 and identify Manifestations. Exact byte matching is independent of bibliographic matching. Equivalent ISBN plus compatible embedded metadata reuses existing Work/edition while preserving additional representations; different ISBN editions remain separate. Weak or conflicting candidates require durable review. An owner-scoped advisory session lock serializes matching through publication and is destroyed on cancellation/stale execution; restart revalidates candidates and retains prior attempt history. Duplicate publication verifies live membership and bytes, reuses canonical records and records its own publication/cleanup intent without another transfer. Existing metadata, user overrides and unrelated representations are never updated by matching. `identityHashing` supports full/on-demand/disabled matching and `duplicateHandling` supports reuse/review/keep; mandatory storage verification evidence remains independent. General external no-hash storage, broader identifier types and cross-module matching remain open.

**Acceptance:** Hash-disabled external files can register without false exact-duplicate claims.

## ING-10 — Stage 05: Metadata reconciliation

- [x] **ING-10.01** Collect all enabled applicable independent provider candidates
- [x] **ING-10.02** Normalize values before voting
- [x] **ING-10.03** Reuse canonical genre and language aliases
- [x] **ING-10.04** Implement equal-source consensus and configurable provider weights in Metadata
- [x] **ING-10.05** Abstain on no result or unavailable provider
- [x] **ING-10.06** Accept valid single-source result
- [x] **ING-10.07** Resolve ties using existing metadata then provider priority
- [x] **ING-10.08** Deduplicate upstream source votes across cache, dump and API
- [x] **ING-10.09** Keep edition-compatible candidates together
- [x] **ING-10.10** Treat explicit user edits as authoritative source
- [x] **ING-10.11** Protect individual fields and allow explicit unlock
- [x] **ING-10.12** Persist selected and conflicting candidates with provenance
- [x] **ING-10.13** Aggregate canonical genres without inventing unknown genres
- [x] **ING-10.14** Allow blank optional fields
- [x] **ING-10.15** Define module-specific identity completeness
- [x] **ING-10.16** Separate database enrichment from physical file writeback
- [x] **ING-10.17** Allow bypass of enrichment or writeback independently
- [x] **ING-10.18** Support targeted alias renormalization without remote requests
- [x] **ING-10.19** Recheck field protection at commit time

**Provider pluginization evidence:** [Contract and authoring guide](METADATA-PROVIDERS.md), [registry](../src/server/modules/metadata/registry.ts), [shared service](../src/server/modules/metadata/service.ts), [merge](../src/server/modules/metadata/merge.ts). Hardcover/Open Library own configuration, response validation and mapping; existing functional providers declare the same plugin identity/version/upstream contract. Application context shares the ingestion capability registry. Unit fixtures exercise independent providers, an additional registered provider, optional operation availability, cancellation, malformed responses, 7/12 consensus, weighted minority, upstream mirrors, priorities, union, missing fields and edition-identifier conflicts. PostgreSQL refresh tests verify retained original evidence, vocabulary/language normalization, canonical writes and intentional JSON-null clears; canonical writes reject stale protection snapshots. Worker ingestion persists shared embedded reconciliation in stage outcomes, and bounded authorized bulk Book refresh uses ordinary metadata jobs. Commands/results and remaining limits are recorded in the provider guide.

**Current safeguards:** ING-10.09 validates compatible ISBN/ASIN cohorts, distinguishes Work and edition fields and excludes conflicting/unknown edition evidence. ING-10.19 uses a subject-scoped transaction for protection, canonical writes and provenance; PostgreSQL tests exercise both race orders, intentional null clears and rollback. ING-10.08 deduplicates registered upstreams across implemented local dataset, cached and API candidates; local retrieval returns one ordinary provider contribution. ING-10.13 retains unknown-term suggestions. Registered alias-only maintenance is exposed in Formatting. Physical writeback remains an independent policy with existing Books EPUB/sidecar support; other writers are unavailable. Module/field completeness and effective offline/remote/deferred intake policies are implemented; dataset lifecycle has its own evidence. See [provider infrastructure evidence](METADATA-PROVIDERS.md#shared-infrastructure-validation).

**Acceptance:** 7 of 12 votes wins in consensus; weighted mode uses configured weights; en/eng/English converge; user edits survive concurrent enrichment.

## ING-11 — Provider cache and API protection

- [x] **ING-11.01** Persist provider-specific normalized candidate cache across batches and users
- [x] **ING-11.02** Use normalized keys and stable identifiers
- [x] **ING-11.03** Separate positive, negative and transient failure entries
- [x] **ING-11.04** Support provider-aware expiration and bounded storage
- [x] **ING-11.05** Coalesce concurrent identical requests
- [x] **ING-11.06** Share rate, concurrency and daily budgets across workers
- [x] **ING-11.07** Honor Retry-After and provider terms
- [x] **ING-11.08** Reserve capacity for interactive requests where permitted
- [x] **ING-11.09** Implement provider-wide circuit breaker and limited recovery probes
- [x] **ING-11.10** Defer failed requests instead of immediate per-file retries
- [x] **ING-11.11** Treat authentication failure as administrative issue
- [x] **ING-11.12** Configure per-module bulk thresholds across intake routes
- [ ] **ING-11.13** Support local/cache/embedded-only, deferred remote and approval policies
- [x] **ING-11.14** Prevent small repeated batches bypassing global budgets
- [ ] **ING-11.15** Reuse work, album and artist lookups
- [x] **ING-11.16** Expose cache and provider health metrics

**Implementation evidence:** Migration 0079, [shared infrastructure](../src/server/modules/metadata/provider-infrastructure.ts), outbound admission and registered cache cleanup implement candidate caching, bounded claims/retention, live shared budgets, Retry-After and circuit probes. [Targeted PostgreSQL evidence](METADATA-PROVIDERS.md#shared-infrastructure-validation) includes separate processes, termination/recovery, stale-owner rejection, negative caching, TTL/quota changes, cancellation and HTTP/body timeouts. Positive cache evidence remains usable during outages. ING-11.08 now reserves concurrency and window/day units for interactive requests when provider capacity permits; single-slot calls cannot be preempted. ING-11.10 uses canonical-subject deferred jobs, bounded retry eligibility and cycle-wide failed-provider suppression. ING-11.11 now persists a credential-scoped authentication pause across restarts; provider status gives an actionable administrative message. Changed configuration or an authorized connection test permits retry without resetting shared budgets/backoff. ING-11.15 can reuse identical normalized lookups; broad module-level subject coalescing remains open. ING-11.16 has authorized policy/control inspection, not complete cache metrics or UI. The 50k outage workload below has not been executed.

**Acceptance:** A provider outage during 50k imports does not generate 50k repeated failing requests.

## ING-12 — Local datasets and mirrors

- [x] **ING-12.01** Define provider dataset manifest and adapter contract
- [x] **ING-12.02** Implement Open Library and MusicBrainz initial adapters after format/license review
- [x] **ING-12.03** Offer UI download of latest official release
- [x] **ING-12.04** Support registered and administrator-defined mirrors
- [x] **ING-12.05** Support local archive import and designated dataset storage
- [x] **ING-12.06** Validate URLs, redirects and network access; protect against SSRF
- [x] **ING-12.07** Check disk space and supported format
- [x] **ING-12.08** Support resumable downloads and published checksums where available
- [x] **ING-12.09** Extract safely and index through background jobs
- [x] **ING-12.10** Isolate lookup datasets from canonical library tables
- [ ] **ING-12.11** Benchmark storage/index approach before selecting implementation
- [x] **ING-12.12** Stage updates separately and atomically activate validated version
- [x] **ING-12.13** Retain previous working dataset on failure
- [x] **ING-12.14** Support manual, notify and automatic update modes
- [x] **ING-12.15** Support archive retention and dataset removal
- [x] **ING-12.16** Expose progress, version, size and errors
- [x] **ING-12.17** Use same provider identity for local/cache/remote votes

**Implementation evidence (2026-12-05):** [Dataset setup and limits](METADATA-DATASETS.md), [shared lifecycle](../src/server/modules/metadata/datasets.ts), provider-owned [Open Library](../src/providers/open-library/dataset.ts) and [MusicBrainz](../src/providers/musicbrainz/dataset.ts) adapters, migrations 0080/0081 and `metadata.dataset.*` tasks. Isolated PostgreSQL fixtures exercise actual gzip/tar.xz reads, local candidate provenance persisted through refresh, offline/cache/API policies, failed-update preservation, replacement, cancellation/checkpoint replay, source retention, mirrors/checksums, quotas, authorization, cleanup and a killed/restarted pg-boss worker. Local misses abstain; dataset activation never enqueues a library refresh.

**Remaining acceptance:** ING-12.03 now has a registered check/import UI, local archive import, version integrity evidence and eligible retry/cancel/inactive removal. ING-12.08 verifies published checksums and recovers indexing checkpoints, and interrupted HTTP downloads now resume from owned partial artifacts using Range/If-Range, validator/range checks and full checksum verification where published. Servers ignoring Range restart safely. ING-12.11 full-catalog sizing and import benchmarks were not run. ING-12.14 uses the existing registered metadata maintenance schedule for manual/notify/automatic policies; Wave B exposes those settings and resource quotas. Imports support only the documented current OL records and MB core release/recording JSON subset. Linux Docker/multi-architecture execution is not claimed by native Windows fixture validation.

**Final validation:** [Recorded selections and failure resolutions](METADATA-DATASETS.md#validation-evidence--2026-12-05) cover 47 integration cases and 51 unit cases across targeted runs, including actual worker termination/restart. The 0079 → 0081 upgrade preserves existing canonical data and offline policy. Full-catalog scale and production-platform coverage remain open as stated above.

**Acceptance:** Failed dataset update leaves old version usable; local ingestion requires no API calls.

## ING-13 — Deferred enrichment

- [x] **ING-13.01** Persist pending logical metadata subjects rather than duplicate file requests
- [x] **ING-13.02** Publish usable media with Marked for enrichment status
- [x] **ING-13.03** Keep enrichment status independent of ingestion outcome
- [x] **ING-13.04** Use nonconfigurable random 31–150 minute delay after each cycle
- [x] **ING-13.05** Persist next eligible execution and prevent overlapping cycles
- [x] **ING-13.06** Do not replay missed cycles after downtime
- [x] **ING-13.07** Process small internally bounded batches
- [x] **ING-13.08** Use oldest eligible ordering with module fairness
- [x] **ING-13.09** Recheck embedded data, datasets and cache before remote calls
- [x] **ING-13.10** Respect provider budgets and circuit breakers
- [x] **ING-13.11** Allow enable, disable, pause and authorized manual request
- [x] **ING-13.12** Retry transient failures later, including end-of-import opportunity
- [x] **ING-13.13** Distinguish no new metadata from failed retrieval
- [x] **ING-13.14** Mark sufficiently complete items complete; incomplete identity needs review
- [x] **ING-13.15** Avoid infinite retries; retain unresolved reason and manual retry
- [x] **ING-13.16** Make pending items eligible for local-only processing after dataset activation
- [x] **ING-13.17** Protect user edits and update affected indexes
- [x] **ING-13.18** Expose queue status and aggregated exceptions without per-cycle notifications

**Implementation evidence:** [Automatic enrichment](METADATA-ENRICHMENT.md) connects production stage 05, transactional publication intent and registered `metadata.enrichment.apply/cycle` tasks (migrations 0082-0083). `tests/metadata-enrichment.test.ts` exercises actual PostgreSQL/pg-boss jobs, offline cached/dataset candidates, bulk policy, canonical subject deduplication, null protection and real worker termination/restart with fenced stale writes. Policies define applicable required identity/desired fields; missing required identity enters existing review. ING-13.12 remains partial: bounded ordinary-cycle retry exists, but no end-of-import special trigger. ING-13.16 is implemented by durable dataset activation work and the existing maintenance.dataset-local task; activation schedules eligible local-only work and never an unconditional full-library refresh. ING-11.13 remains partial because approval workflows are not implemented. See provider evidence for actual final test counts and platform limits.

**Acceptance:** Published media stays usable; scheduler persists jitter and never floods providers after restart.

## ING-14 — Stage 06: Conversion and normalization

- [x] **ING-14.01** Define target representation contracts including EPUB 3.3
- [x] **ING-14.02** Register selectable converter adapters per file type
- [x] **ING-14.03** Evaluate Storyteller library/service integration and licensing
- [x] **ING-14.04** Test Storyteller before selecting it as default for supported operations
- [x] **ING-14.05** Validate generated EPUB using suitable conformance checks
- [x] **ING-14.06** Skip compliant input when policy permits
- [x] **ING-14.07** Preserve source on failed conversion
- [x] **ING-14.08** Track derived artifacts and conversion provenance
- [x] **ING-14.09** Support optional conversion and configured fallback
- [x] **ING-14.10** Defer Calibre-like TOC stripping/regeneration to V2

**Acceptance:** Alternative converter can replace Storyteller; invalid output never replaces a valid original.

**Publication conversion evidence (2026-12-06):** [Implementation and acceptance](PUBLICATION-CONVERSION.md). Storyteller 1.1.1 upgrades EPUB; the bundled Foliate-js revision `78914aef4466eb960965702401634c2cb348e9b1` converts ordinary DRM-free FB2, MOBI, AZW with MOBI content, and AZW3/KF8 through a reusable publication export contract. Stage 06 selects format-compatible registered converters; standalone epubcheck 5.3.0 checks outputs. Source retention, owned artifacts, original fallback, ordinary derived-item publication, authorization and fenced recovery remain in the shared pipeline. `tests/ingestion-conversion.test.ts` passed **11/11 Linux Docker amd64** against fresh isolated PostgreSQL with real workers, including content, navigation, notes, image, source retention, read-only derivatives and killed-owner recovery. `tests/processing-policy-api.test.ts` passed **9/9** with compatible registry selection and unsupported-pair rejection. Broad legacy and DRM compatibility remains outside this acceptance.

## ING-15 — Stage 07: Enhancement

- [x] **ING-15.01** Register independent enhancement capabilities
- [x] **ING-15.02** Support EPUB Media Overlays in V1
- [x] **ING-15.03** Evaluate Storyteller alignment capability separately from conversion
- [ ] **ING-15.04** Support applicable artwork, chapters and other module enhancements
- [x] **ING-15.05** Declare heavy processor resource requirements
- [x] **ING-15.06** Limit concurrency independently of light ingestion jobs
- [x] **ING-15.07** Support optional skip, defer and retry
- [x] **ING-15.08** Publish usable representation before optional enhancement when permitted
- [x] **ING-15.09** Validate enhancement artifacts before attachment

**Completion evidence (2026-12-06)** [Storyteller CTC acceptance](PUBLICATION-ENHANCEMENT-FEASIBILITY.md) records real-worker cancellation, killed-owner recovery, fencing, verified emissions reuse, idempotent derivative publication, abandoned-workspace cleanup and independent alignment admission on Linux amd64. DNS and Compose endpoints use checked socket resolution and bounded requests. Word overlays preserve unread text and existing valid overlays. Stage 07 passed desktop/mobile browser checks in both themes. Official optional processor distribution remains disabled pending license obligations. ING-15.04 covers other module enhancements and remains outside this CTC milestone.

**Acceptance:** Small hosts can limit heavy jobs without stopping normal ingestion.

**Organization/storage functional milestone (2026-12-06):** [Implementation, representative evidence and remaining acceptance](INGESTION-STORAGE-POLICIES.md). Existing safe transfer and recovery infrastructure is retained. Module/profile/explicit storage policies now govern assigned destinations, naming, copy/move/reference/opt-in hardlink and independent original retention. Targeted reprocessing preserves published representations and canonical identities. Consolidated filesystem/platform/recovery and administration acceptance remains open.

## ING-16 — Stage 08: Organization

- [x] **ING-16.01** Reuse existing file and directory naming patterns
- [x] **ING-16.02** Reference naming patterns from profiles
- [x] **ING-16.03** Resolve explicit destination rules and module default mount
- [x] **ING-16.04** Support profile destination overrides
- [x] **ING-16.05** Preview resulting paths and detect collisions
- [x] **ING-16.06** Sanitize names and enforce allowed roots
- [x] **ING-16.07** Never silently overwrite unrelated media
- [ ] **ING-16.08** Hold in staging if no eligible destination exists

**Acceptance:** Books route to books mounts and comics can route to a dedicated destination.

**Conversion-specific ING-05/ING-17/ING-21 evidence:** registered converters and validators declare versioned contracts, targets, heavy resource and cancellation; mandatory archive/CRC/storage/authorization gates stay in core. Independent conversion tasks share durable ownership and bounded staging reservations. Verified artifacts carry producer attempts, source evidence and validator versions; original publication transactionally creates an idempotent artifact-backed child attached to the same canonical identity. Linux/Windows conversion acceptance proves authorized managed derivatives from read-only hash-disabled inputs and no source mutation. This does not close broader mount-permission, retention-policy, processor-configuration or physical/network-filesystem acceptance.

## ING-17 — Stage 09: Storage and verification

Current foundation: [storage independence evidence](INGESTION-CROSS-MODULE.md#foundation-reconciliation-and-storage-independence). Explicitly unsupported links use a durably owned exclusive-copy fallback; unverified filesystem names are never published or scanned as completed Files. Native atomic rename-no-replace and actual physical/network filesystem validation remain open.

Final acceptance: 35 new storage cases and 109 shared worker regressions passed together (144 tests, nine files, no failures/skips), including actual termination around transfer, publication and opt-in EPUB retirement. Reference-only hashing/authority and managed derivative routing are tested; source preservation remains the default. See [commands, migration checks and remaining limits](INGESTION-CROSS-MODULE.md#foundation-acceptance-2026-12-04).

- [x] **ING-17.01** Distinguish staging, managed destination and external mounts
- [x] **ING-17.02** Support copy, move, reference and opt-in hardlink
- [x] **ING-17.03** Default hardlinks off per mount
      Source hardlinks now require opt-in independently on both mounts. The existing finalization link and exclusive-copy fallback remain separate implementation details.
- [x] **ING-17.04** Treat hardlinked content as shared; detach before authorized mutation
- [x] **ING-17.05** Enforce mount-level write, move, delete and hash permissions
- [x] **ING-17.06** Copy to temporary destination, verify, commit then retire source
      Managed formats reuse the existing copy/verify/publication and independent retirement protocol. Representative non-EPUB retirement passes; broader module/platform combinations remain release acceptance.
- [ ] **ING-17.07** Use suitable verification without persisting content hash when disabled
      External/read-only ingestion, scans and reconciliation use nullable hashes and explicit source-observation evidence. Managed storage still requires integrity hashing; general hash-disabled managed transfer verification remains open.
- [x] **ING-17.08** Support preserve, archive, delete-after-verification and time-limited retention policies
      Preserve, bounded archive and delayed retirement now use independent original retention. Source retirement supports eligible managed formats, with live authority and registration checks. Identity-proven interrupted archive reclamation now has actual-worker Linux acceptance in [shared maintenance](MAINTENANCE-IMPLEMENTATION.md); uncertain creations remain intentionally retained.
- [ ] **ING-17.09** Recover interrupted cross-volume transfers
      Copy across independent storage roots is interruption-tested. Physical cross-device and network mount validation remain open.
- [x] **ING-17.10** Prevent source retirement before durable registration
- [x] **ING-17.11** Clean abandoned artifacts only after recovery checks
- [x] **ING-17.12** Handle disk exhaustion safely
- [ ] **ING-17.13** Keep failed files in staging; optional quarantine

**Acceptance:** Crash or full disk never destroys the only valid copy; external source remains untouched by default.

Managed EPUB evidence: [pipeline and independent cleanup](../src/server/modules/ingest/pipeline.ts), [cleanup dispatch reconciliation](../src/server/modules/ingest/state-service.ts), and [real-worker interruption tests](../tests/ingestion-transfer-recovery.test.ts). Temporary paths are reserved before creation; recorded inode and checksum evidence permits safe reuse. Unconfirmed creations are retained for review. Finalization never overwrites an occupied destination. Canonical/search publication and cleanup dispatch commit together; cleanup and retirement have independent persisted states. Retirement rechecks live managed-storage permission, canonical registration, source references, identity and content, with a durable quarantine path and destination safety link throughout removal.

Source preservation remains the default. Authorized Books processing policy can opt future EPUB imports into `sourceRetirement: delete-after-publication`; original archival, absent or ambiguous policy retains the source. Other-format retirement and archive/time-based policies remain open. Reference-only intake is implemented in the current storage-independence wave. The destination-local hardlink fast path does not hardlink the intake source. A durable exclusive-copy fallback now handles explicitly unsupported hardlinks; see the current foundation evidence. Windows tests use separate roots on one physical volume. Physical cross-device, network filesystem and host-power-loss validation remain open; POSIX directory sync is implemented but not exercised on this host.

Migration 0059 adds independent cleanup/retirement state and a pending-recovery index. Fresh migration and a populated 0058-to-0059 upgrade were verified against isolated PostgreSQL, preserving Book/File/transfer counts, defaulting existing transfers to `pending` cleanup and `retained` source, and allowing repeat startup migrations without changes.

All 20 storage/publication acceptance cases passed using actual PostgreSQL and pg-boss worker processes: termination during partial copy, after copy, before/after finalization (including filesystem success before checkpoint commit), during/after publication, and before/after source removal. Assertions cover single canonical record/membership/search document, inode and modification-time reuse, retained default source bytes, cancellation, live registration, changed sources, revoked storage permissions, unrelated destination collisions, injected `ENOSPC`, and a PostgreSQL trigger rejecting file registration. An unconfirmed creation is retained for review rather than guessed to be owned. Windows file flushing uses writable handles; test fixture teardown now removes its own queued cleanup and database roots before deleting temporary storage.

Final validation: `pnpm vitest run tests/ingestion-transfer-recovery.test.ts tests/job-execution.test.ts tests/ingest-filesystem.test.ts tests/ingestion-state.test.ts tests/processing-policy-api.test.ts tests/path-security.test.ts` passed all 55 tests across six files without skips on a fresh isolated PostgreSQL database. This includes real-worker fencing/admission, automatic cleanup dispatch, immutable opt-in retirement policy, and propagation of filesystem permission errors instead of treating them as missing files. `pnpm typecheck`, ESLint on all changed TypeScript files and `git diff --check` passed. The full repository suite was not run.

## ING-18 — Stage 10: Publication and reporting

- [x] **ING-18.01** Register canonical library records transactionally
      Books/TTRPG, Audiobooks, Music, Movies, TV and local Podcasts commit their canonical relationships, Files/Representations, owner membership, search and publication intent in the fenced transaction. Required coordinated groups share that transaction; ready episodes publish independently.
- [x] **ING-18.02** Publish ready items or groups incrementally in internally tuned batches
- [x] **ING-18.03** Avoid waiting for whole import or optional deferred enrichment
- [x] **ING-18.04** Index published media and emit normal library events
      Search and indexing state retain their existing transaction. Publication now records an idempotent private `library.published` activity event in the same transaction.
- [x] **ING-18.05** Maintain idempotent publication and recovery
- [x] **ING-18.06** Distinguish completed, partial, needs attention, failed, duplicate, unsupported and cancelled
- [x] **ING-18.07** Treat policy skips and deferred enrichment as expected outcomes
- [x] **ING-18.08** Finalize batch when items settle, not when deferred enrichment finishes
- [x] **ING-18.09** Deliver concise summary with detailed grouped exceptions
- [x] **ING-18.10** Provide retry, correct, accept partial, dismiss and export actions
- [x] **ING-18.11** Notify initiator and configured recipients; systemic failures early
- [x] **ING-18.12** Retain report after notification dismissal
- [x] **ING-18.13** Support CSV and JSON report export

**Functional evidence (2026-12-06):** [Publication reporting](INGESTION-REPORTING.md) records shared outcome projections, optional-child-independent settlement, owned persistent reports, bounded JSON/CSV export, grouped acknowledgements, existing retry/reprocessing actions, Stage 10/profile reporting policies and deduplicated batch/intervention notifications. Configured recipients remain subject to private report ownership; non-owners are suppressed. No generic identity merge or delegated report sharing is added. Internally bounded publication/admission is preserved; performance tuning and the hours-long import release gate remain open.

**Acceptance:** Perfect files appear early during hours-long imports; report emphasizes failures rather than successful individual files.

## ING-19 — External media management

External/read-only mounts now use the existing ten-stage pipeline in place, with an owned watched source in the same library mount. Extraction requires an explicitly configured managed derivative destination. Live authority/source checks, source-preserving cleanup and bounded non-destructive maintenance are implemented; see [worker acceptance](INGESTION-CROSS-MODULE.md#foundation-reconciliation-and-storage-independence). Hash-disabled copying into managed storage is explicitly unavailable; reference-only ingestion does not claim byte equivalence.

- [x] **ING-19.01** Allow mounts marked externally managed (including arr applications)
- [x] **ING-19.02** Run applicable partial pipeline in place
- [x] **ING-19.03** Default source mutation, renaming, moving and conversion off
- [ ] **ING-19.04** Allow hashing disabled without blocking enrichment
      Embedded and provider metadata lookup do not require content hashes; in-place publication retains source-observation evidence rather than claiming exact byte equivalence. Deferred enrichment is independent of media availability. Dedicated hash-disabled enrichment acceptance remains outstanding.
- [x] **ING-19.05** Store derivatives in managed storage by default
- [ ] **ING-19.06** Detect missing, moved and changed files
      Bounded maintenance records missing files, reports changed observations and preserves canonical state. Same-device/inode rename reassociation is tested; cross-device moves and broader reconciliation policies remain open.
- [x] **ING-19.07** Attempt reassociation without hashes
- [ ] **ING-19.08** Preserve user history by default; support configurable removal policy
      Missing/changed/renamed observations retain canonical identities, representations and user progress. Configurable removal remains unimplemented.
- [x] **ING-19.09** Avoid watcher feedback loops and duplicate registration
- [x] **ING-19.10** Apply mount-specific hardlink opt-in independently

**Acceptance:** External library synchronization never unexpectedly reorganizes or deletes source media.

## ING-20 — Administration and review

**Wave C evidence:** [Shared operational surfaces and bounded rendering](ADMINISTRATION-WAVE-C.md) close supported server-paginated monitoring without allocating one pg-boss job per discovered item. ING-02.06 uses the existing dispatcher for global/class/processor limits. Archive reservation now enforces live administrator temporary budgets/free-space floors; all-processor/mount and long-I/O acceptance remains TASK-03.05/09. A default disabled implementation records a blocked stage and actionable review without publication; re-enable and owning group retry reuse the same durable item. Item retries reject a still-running owner and concurrent duplicate retries. Broader generic bulk review and ING-23 performance gates remain open.

- [x] **ING-20.01** Build overview with module/file-type routing and profile selection
- [x] **ING-20.02** Provide individual pages for all ten stages
- [x] **ING-20.03** Configure replacement and ordered hooks on relevant stage page
- [x] **ING-20.04** Reuse provider, storage and plugin settings rather than duplicate them
- [x] **ING-20.05** Show effective policy and dry-run destination/operations
- [x] **ING-20.06** Expose batch and item progress with stage drilldown
- [x] **ING-20.07** Virtualize large lists and paginate server-side
- [ ] **ING-20.08** Show enrichment filter and detail-page status
- [ ] **ING-20.09** Provide bulk review and retry controls
- [ ] **ING-20.10** Show provider cache, budgets, datasets and failures
- [x] **ING-20.11** Use shared Tasks & Jobs for execution controls
- [x] **ING-20.12** Enforce administrative authorization and redact secrets

**Acceptance:** Administrator can explain exactly what will happen to an EPUB before importing it.

**Administration Wave A:** [Configuration and storage/ingestion presentation](ADMINISTRATION-WAVE-A.md) supplies actual module/file-type/profile/mount context, all ten stages, registered selection/hook controls, dry-run plans, shared report/task links and backend authorization. Existing reports own stage drilldown and eligible actions. Wave C closes ING-20.07 for supported operational lists through bounded server pages (50 default/100 maximum) and bounded rendering; virtualization is unnecessary for these page sizes. Large-library performance acceptance remains ING-23/ADMIN-17.10; ING-20.08/10 comprehensive Metadata presentation remains ADMIN-10-12, and generalized bulk review remains in its owning work. No placeholder processors or duplicate scheduler are added.

## ING-21 — Reprocessing and recovery

- [x] **ING-21.01** Retry same durable item rather than create duplicates
- [ ] **ING-21.02** Compute dependency closure for targeted stage reruns
      Explicit metadata, conversion, enhancement and organization/storage paths reuse existing checkpoints and artifacts. Arbitrary dependency closure remains open.
- [x] **ING-21.03** Reuse valid artifacts and invalidate stale downstream outputs
- [x] **ING-21.04** Allow metadata-only refresh and alias-only renormalization
      Existing enrichment performs metadata refresh; registered `maintenance.aliases` performs alias-only renormalization with no provider lookup. Formatting exposes the existing task. Earlier absence claims are superseded by maintenance/Wave B acceptance.
- [x] **ING-21.05** Reconcile filesystem and database after interruption
      Grouped publication, ZIP-derived members and embedded-artwork children use the same fenced recovery and independent cleanup. Source/group request evidence survives interrupted intake; retry restores declared membership rather than silently importing standalone. See [group/recovery validation](INGESTION-CROSS-MODULE.md#grouped-audiobooks-and-music).
      Inferred plans are frozen before attachment, changed single-publication observations have distinct group identity, and coordinated reference publication preserves live source-observation matching. Automatic intake/publication termination and reference rename regression evidence are recorded with [automatic grouping](INGESTION-CROSS-MODULE.md#automatic-grouping).
- [x] **ING-21.06** Preserve already published media on cancellation
- [ ] **ING-21.07** Respect current permissions and protected fields
      Recovery/cleanup and explicit reprocessing reread current authority. Metadata refresh reuses protected-field synchronization, and organization uses current canonical titles/overrides. Broader concurrent multi-stage acceptance remains open.
- [x] **ING-21.08** Record policy changes and explicit reprocessing decisions

**Acceptance:** Retrying a failed enhancement does not repeat successful conversion or delete published media.

## ING-22 — Cross-module integration

The [approved inventory](file_formats.md) is enforced by the [shared format registry](../src/shared/media-formats.ts) in the active classifier. Module assignment uses authorized destination/context, not an extension default. Audiobooks accept only M4B/M4A/MP3/OPUS. AZW retains its own format identity, with internal parsing shared with MOBI/AZW3. FB2 uses a registered bounded XML extractor. CBR/CB7 and RAR/7Z transport use the shared native reader when the required current decoder and process limits are available; otherwise they record explicit unavailable outcomes. ZIP transport uses bounded owned extraction and durable derived children; associated inputs require an authorized group or parent and do not publish independently. Inventory-version fingerprints prevent reuse of earlier admission checkpoints after a restriction. Eligibility remains distinct from operation readiness and reader/player support. Performance work remains deferred.

2026-12-03 functional milestone: PDF, CBZ and Palm/MOBI containers now use the existing EPUB orchestrator, transfer intents, no-clobber finalization, transactional Books publication and independent cleanup. No second orchestration engine was added. Comics select the persisted Comics processing policy and naming capability while retaining the approved Book identity/storage model. Registered `feylore.comics.comicinfo` extracts bounded embedded ComicInfo title, authors, series, number, language and identifiers; DTD/entities are rejected. Unsupported embedded extractors use `feylore.publication.filename` with explicit `provenance=filename` and `embeddedMetadata=unavailable`. Series and other descriptive fields remain in durable metadata checkpoints; full canonical reconciliation beyond existing title/authors remains open. Conversion/enhancement retain explicit policy skips. Content advisory locks serialize exact bytes even when filenames differ. The shared file service checks library membership for WEM-linked content before generic GET/HEAD streaming.

Single-file audiobook adoption uses the same loop and a registered source-path audio-tag extractor, reusing the existing metadata mapping. Current audiobook admission is restricted to M4B, M4A, MP3 and OPUS by the approved registry. The authorized destination selects a persisted module policy; uploads can supply `targetLibraryId` in the query. Signature classification, owner-scoped identity matching, audiobook WEM/authors/narrators/genres/technical metadata, membership, search and publication use the verified-storage transaction. Cleanup locks the appropriate canonical domain record. New audio imports preserve sources, with explicit conversion/enhancement skips. Early WAV fixtures predate the approved inventory restriction and are historical evidence only. Current MP3/group/artwork fixtures, duplicate reuse and worker termination exercise this integration; exhaustive approved audio codec and ASIN matching coverage remain open.

The regression evidence is recorded in [cross-module implementation evidence](INGESTION-CROSS-MODULE.md). Declared multifile audiobooks, Music albums/tracks, companion execution and bounded ZIP transport now use the existing ten-stage pipeline and transactional publication. Superseded managed Audio/Music adapters have been removed. Movies and TV now also use registered bounded video inspection, owner-scoped identity, multipart/companion declarations, independent episode publication and the verified-storage transaction. Superseded video adapters and the direct TV import loop have been removed. Local Podcasts now publish private feedless Show/Episode records and companions through the same transaction; RSS/feed synchronization remains unchanged. TTRPG publishes user/library context and assets on existing Book identities without duplicate canonical publication. These are functional milestones, **not completion of all ingestion requirements**: Broader codec/conformance coverage and retirement beyond the established EPUB opt-in remain unfinished. Approved RAR/7Z readers and CBR/CB7 publication are now implemented; encrypted/multivolume inputs are rejected. Reference-only storage and bounded automatic grouping are implemented with the limits in the current evidence. Remaining module registration methods cannot safely be invoked unchanged inside the final publication boundary. Source preservation remains the default. Hardlink-independent exclusive-copy finalization is implemented; native atomic filesystem no-replace rename, physical/network filesystem and host-power-loss validation remain outstanding V1 storage requirements.

- [x] **ING-22.01** Inventory Books, Audiobooks, Music, Movies, TV and other enabled module contracts
- [ ] **ING-22.02** Register supported processors and file types per module
- [x] **ING-22.03** Support album and multifile audiobook grouping
      Owned append-only declarations and bounded automatic discovery use nested disc/member names, coordinated/incremental publication, late companions, duplicate/review handling and worker recovery. CUE segmentation and broader chapter/container acceptance remain open.
      Final refinement validation passed 89 tests across five files without skips on fresh isolated PostgreSQL with real workers, including intake termination/restart, overlapping roots, nested archive discs and independent album companion ownership. See [recorded commands and evidence](INGESTION-CROSS-MODULE.md#embedded-audiomusic-artwork-and-playback).
- [ ] **ING-22.04** Preserve module-specific metadata and relationships
      Local Podcast show/episode ordering, dates, owned artwork, private access/downloads and feedless publication are implemented. TTRPG context classifies existing Books and owns associated maps/publication assets with bounded library presentation. See [local adoption evidence](INGESTION-CROSS-MODULE.md#local-podcasts-and-ttrpg-adoption).
      Final adoption evidence: 20 local real-worker cases, 89 shared recovery/video cases and 37 existing RSS/audio/download/format cases passed without failures/skips on fresh isolated PostgreSQL. Migration 0066 preserves populated ingestion and RSS state through upgrade/repeat startup. Broader field/decoder, campaign and specialized shelf work remains outside this ingestion milestone.
      Movies and TV now preserve separate canonical models, series/seasons/episodes, shared multi-episode Files, ordered multipart representations and protected covers/runtime. Numbering comes from bounded filename evidence or explicit episode declarations. Broader embedded tags and full canonical field reconciliation remain open; see [Movie/TV evidence](INGESTION-CROSS-MODULE.md#movies-and-tv-adoption).
      Movie/TV adoption passed 26 PostgreSQL/real-worker cases without skips after the dependency/CI updates, including multipart transaction rollback/restart, independent episode publication, concurrent duplicates, companions, authorized access and source retention. The implementation is in `6429449`; broader cross-module completion remains open.
      Final updated-dependency regressions passed 80 shared/API/playback cases across eleven files and 45 unit cases across ten files, without failures/skips. Migration 0065 passed fresh and populated upgrade/repeat-startup checks; typechecks and scoped lint passed. Movie/TV adoption is complete for this milestone; no full-suite or release claim is made.
- [x] **ING-22.05** Distinguish unsupported reader rendering from ingest support
- [ ] **ING-22.06** Verify canonical search, shelves and user history integration
- [x] **ING-22.07** Document unsupported formats and module gaps explicitly
      The approved format/role inventory and separate operation-readiness matrix are maintained in `file_formats.md`; remaining module/group/archive gaps and observed validation are in `INGESTION-CROSS-MODULE.md`. Subsequent shared integration passed 124 tests and Audio/Music/playback regressions passed 91 on fresh isolated PostgreSQL, without skips. This does not complete ING-22 adoption.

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
- [ ] **ING-23.17** Run Quick Import, Import Activity, watched-folder and administrative-ingestion regression acceptance with an isolated PostgreSQL database and browser

- [ ] **ING-23.18** Define and validate a configurable Add Media batch-file limit, proposed default ten files, independently of byte-size and worker batch limits.
- [ ] **ING-23.19** Add the Scan code tab to Add Media only when barcode/QR scanning is integrated with physical registration and metadata identification; see [physical-media follow-up](todo_physical_media.md#add-media-scanning-follow-up).

Quick Import, Import Activity and Add Media preset implementation and acceptance evidence are recorded in [the implementation and acceptance report](completed/quick-import-activity.md). On 2026-12-16, acceptance used a disposable PostgreSQL 16 database and Edge desktop/mobile runs. Mixed EPUB, audiobook, music and video publication, per-file routing, authorized profile selection and snapshots, Quick Import skipped-enhancement evidence, routing ambiguity, unavailable storage, Import Activity access/recovery, reporting pagination/statuses, watched-folder, physical-copy, administration-policy and transfer/storage regressions passed. Typechecks, lint, changed-file formatting, migration consistency and production frontend build passed. The full repository Prettier check reports 1,303 files needing formatting. `ING-23.17` remains open because the supplied request described the original EPUB errors as illustrative and included no original EPUBs or correlated logs from which to identify the actual failed operation. SQL lint's PostgreSQL parser was also unavailable (`pglast` is not installed); fresh-database migration application and Drizzle consistency checks passed. The new UI-specific batch limit and Scan code integration remain open as `ING-23.18` and `ING-23.19`.

The 2026-12-16 review reconciliation added a version-2 upload handshake with preflighted bounded manifests and durable per-file receipts; exact group-member authorization; exact profile revision snapshots; Quick Import preservation on both browser contracts; system-wide report-detail reads with viewer-scoped canonical-data withholding; and recovery/cancellation/reporting corrections. Targeted coverage passed for upload (9/9), report security/pagination (10/10), group-member recovery (1/1), cancellation lease recovery (1/1), optional artwork failure (10/10 unit tests), physical registration (11/11), web unit (185/185) and desktop/mobile Edge acceptance (1/1). The broader media partition also exposed a Windows cleanup failure: media published and its processing run succeeded, but the separate cleanup job failed with `authorization_blocked:pg:EPERM`; this and unavailable RAR/7z reader coverage remain acceptance blockers under `ING-23.17`. See the review reconciliation section in the [implementation report](completed/quick-import-activity.md). Do not mark this requirement complete until these blockers and original EPUB diagnosis are resolved or explicitly dispositioned with evidence.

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


## Shared task infrastructure milestone - 2026-12-07

[Shared scheduling and administration](TASK-SCHEDULING-IMPLEMENTATION.md) reuse ingestion dispatch, fenced attempts, correlation IDs and batch reports without changing ten-stage processing. Domain retry and verified artifacts remain authoritative. Randomized deferred scheduling remains unchanged. The [shared maintenance milestone](MAINTENANCE-IMPLEMENTATION.md) now implements identity-proven abandoned archive reclamation, alias-only renormalization, eligible local-only dataset activation processing and one end-of-import deferred retry eligibility pass. Uncertain artifacts remain for review, originals/publications remain protected, and remote cadence/backoff are unchanged. Linux actual-worker termination and native RAR/7Z publication regressions cover the new cleanup boundary.

### Administration Wave B reconciliation ? 2026-12-07

[Functional evidence](ADMINISTRATION.md#wave-b-functional-implementation) closes the implemented metadata administration controls, reconciliation/update policy separation, stored-evidence previews, alias safety and measured provider/cache diagnostics. Stage 05 continues to reference these authoritative settings and existing profile overrides. Unknown genres remain reviewable raw values/suggestions rather than invented canonical taxonomy entries (ING-10.13 now excludes unknown raw genres from automatic canonical values while preserving suggestions/source evidence). ING-11.11 now has redacted persistent authentication suspension and explicit configuration/test recovery. ING-11.13 still excludes an approval workflow; ING-11.15 broader artist/work coalescing and ING-12.11 full-catalog benchmarks remain open. ING-12.08 continuation is now implemented; ING-13.12 end-of-import eligibility was already implemented in shared maintenance. This is functional administration evidence, not large-library or release acceptance.

### Music import authorization follow-up (resolved 2026-12-09)

- [x] Reconcile `tests/music-ingest.test.ts:149` (“enqueues album import via API”): expected HTTP 202, observed HTTP 403. Resolved by the consolidated closure: indexed intake now validates all file access, owned watched-source authority and an explicit/module-default destination before dispatch, then uses normal workers. The Wave B validation reproduced the same result against an unchanged `cd903ac` archive in a separate fresh database (2 passed, 1 failed); see [recorded evidence](ADMINISTRATION.md#wave-b-validation--2026-12-07). The 2026-12-08 milestone review confirmed that the fixture and intake authorization route are unchanged between `cd903ac` and `ed3a812`. The failure occurs before metadata execution, so it is unrelated to Wave B metadata configuration and its UI follow-up. Do not treat the passing metadata suites as resolution of this import fixture failure.


## Wave D functional handoff — 2026-12-08

[Consolidated ingestion, metadata, task and administration functional gaps](ADMINISTRATION-WAVE-D.md#remaining-functional-handoff) distinguish implemented administration controls from missing owning-domain behavior. ING-20 provider/cache/dataset visibility is supplied by authoritative Metadata/Operations pages from Waves B/C; generic bulk correction and broader targeted dependency closure are not blanket-complete. Existing live actor authority is preserved; account disablement additionally requests running actor/submission-owned cancellation without promising immediate long-I/O interruption. The Music API-import 403 is resolved by the shared indexed intake correction and actual API/worker fixtures. Processor/mount resources, long-I/O ownership, network filesystem/platform acceptance, large-library workloads, optional processor licensing, application image validation and full-suite/release gates remain open. No unrelated media or reader behavior was implemented.


## Consolidated functional disposition — 2026-12-09

This owning backlog supersedes stale absence claims in the historical milestone paragraphs. [Consolidated implementation and observed validation](INGESTION-CROSS-MODULE.md#consolidated-functional-closure--2026-12-09) is evidence, not a parallel requirements tracker. IDs are unchanged.

| Classification | Stable requirements and actual remaining boundary |
| --- | --- |
| Confirmed functional defects corrected | Indexed Books/Audiobooks/Music intake bypassed owned source routing; unrelated offline roots blocked registration/discovery; cleanup's broad Work lock deadlocked against enrichment. All use existing services and keep source retention/authorization. |
| Missing ordinary V1 functionality completed | ING-10.13 unknown canonical genres; ING-11.11 persistent authentication pause; ING-12.08 interrupted download continuation. No providers, formats or conversion pairs added. |
| Existing implementation requiring verification | ING-04.05–10 profiles; ING-05.09 hook labels; ING-06–09 supported routing/extraction/identity; ING-07.07 deliberate skips; ING-13.12 end-of-import eligibility; ING-16.08 blocked destination/retry; ING-19.04 metadata without hashes; ING-20.08–10 existing Metadata/Tasks/review surfaces; ING-21.04 alias maintenance; ING-22 supported module adoption. Existing code and representative fixtures supersede blanket absence; broader field/decoder matrices remain acceptance. |
| Remaining functional boundaries, not approved deferrals | ING-05.01/05.05 full stage payload/resource declarations; ING-11.13 a persistent approval queue beyond explicit manual refresh; ING-17.07 general managed transfer without persisted hashes; ING-19.08 configurable missing-content removal; ING-20.09 arbitrary bulk identity correction; ING-21.02 general dependency closure. Existing bounded safe paths work. These broader changes require owning-domain designs/acceptance and remain V1 backlog, not silently reassigned to V2. |
| Performance/scalability | ING-11.15 broader subject/artist coalescing beyond identical cached lookups; ING-12.11 real catalog sizing; ING-23 scale, long workloads and low-resource measurements. Prepared fixtures do not certify capacity. |
| Deployment/platform | ING-17.09 physical cross-device/network filesystems; ING-19.06 cross-device reassociation; native no-replace rename; OS/process/codec and power-loss matrices. Exclusive-copy recovery and ordinary same-device reassociation already work. |
| Security/release | Cutover/retention/access acceptance (ING-01.10/11), broader live revocation/processor bounds (ING-04.10/05.05/21.07), production image, AMD64/ARM64 distribution and optional processor licensing. |
| Explicitly deferred | Executable plugin loading/marketplace, advanced TOC reconstruction, broader unsupported processors/formats and V2 integration features retain their approved boundaries. No reader/playback completion follows from ingestion success. |
| Superseded/stale | Entirely absent admin pages, alias-only maintenance and end-of-import retry; Waves A–D/shared maintenance already implement them. Dashboard and Status remain deliberate placeholders. |

Supported field/provider coverage remains in [file_formats.md](file_formats.md), [provider guide](METADATA-PROVIDERS.md) and [dataset guide](METADATA-DATASETS.md). Video descriptor availability is not a working remote metadata provider. Physical persistence remains limited to existing approved file/sidecar writers; no new format writer is implied.
