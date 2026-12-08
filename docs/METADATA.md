# Feylore — Metadata architecture

**Status:** V1 target architecture; implementation verification pending.  
**Implementation:** [todo_ingestion.md](todo_ingestion.md), ING-08–13, ING-19–23; [todo_tasks.md](todo_tasks.md), TASK-10 and shared execution requirements.

## 1. Purpose and scope

Metadata describes and identifies media independently of its storage location or representation. Feylore must support reliable metadata for a single manually curated book and for imports of hundreds of thousands of media files, without requiring remote services or exhausting their quotas. Metadata is a shared platform service, not a private implementation of the ingestion pipeline.

This document specifies target behavior. MUST denotes a required invariant; SHOULD denotes a preferred design or default. Existing schemas, provider weights, alias services, editing interfaces and module relationships must be audited and extended rather than duplicated. Conceptual entities in this document are not prescriptions for new table names.

| Specification | Authority |
|---|---|
| [INGESTION.md](INGESTION.md) | When processing occurs, effective import policies, stages, publication and reports |
| METADATA.md | Identity evidence, provider contracts, normalization, reconciliation, provenance, cache, datasets and enrichment |
| [STORAGE.md](STORAGE.md) | Mount permissions, file ownership, naming, physical writeback and artifact lifecycle |
| [TASKS_AND_JOBS.md](TASKS_AND_JOBS.md) | Durable execution, resource controls, scheduling, recovery and operational logs |
| [PLUGINS.md](PLUGINS.md) | Registration, capability contracts, compatibility and permissions |

Companion specifications other than INGESTION.md are planned. The implementation backlogs remain the actionable checklists. Older V1 scope restrictions must be reconciled with cross-module ingestion before release.

## 2. Architectural principles

- Canonical library metadata is distinct from raw provider evidence, physical file tags and user-specific activity.
- The user is an authoritative metadata source. Explicit corrections survive automated refresh and enrichment.
- Providers and parsers are self-contained registered implementations, including built-in integrations. The resolver does not depend directly on any provider package.
- Normalize comparable values before reconciliation. Use the existing canonical language and genre aliases across all metadata entry points.
- Support equal-source consensus or existing provider-weighted resolution. Missing results abstain; do not manufacture agreement.
- Identify compatible works, editions and representations before combining descriptive fields.
- Prefer embedded evidence, local datasets and persistent cache over remote requests. Offline operation is a supported path.
- All remote work shares provider budgets across users, modules, workers and task types.
- Publish usable media without waiting for optional enrichment. Missing optional metadata is not a processing failure.
- Database enrichment and physical file writeback are independently controlled. External ownership and field protection cannot be bypassed by plugins.

## 3. Canonical identity and metadata ownership

Reuse the existing Work / Edition / Item model for publications and the equivalent canonical relationships in other modules. A work describes the intellectual creation; an edition describes a particular publication or release; an item describes a held copy or representation. Do not conflate a digital file with a work or an ISBN with a file hash. Physical ownership and digital availability remain independent of descriptive metadata.

| Level | Examples of appropriate metadata |
|---|---|
| Work | Preferred title, creators, subjects, series relationships, original publication information |
| Edition / release | Edition title, publisher, language, edition identifiers, release date, cover |
| Item / representation | Format, duration, codec, dimensions, technical inspection, file-specific identifiers |
| Shared entity | Author, artist, narrator, album, series, show, season, contributor roles |
| User or club state | Reading progress, ratings, goals, notes, shelves and membership; not provider-owned metadata |

These examples are conceptual; existing module schemas determine actual ownership. A translated edition may have a different title and language from the original. An audiobook narrator belongs to the appropriate recording/release, not every edition of a work. Album and track identity, movie cuts, television episode numbering and publication series must preserve their module-specific relationships.

Provider refresh must not overwrite user activity, ownership, shelf membership, club data or historical progress. Canonical IDs remain stable when descriptive metadata changes. External identifiers are namespaced by provider and entity type, validated for syntax and scope, and not assumed globally interchangeable.

### Identity matching

Use validated identifiers, existing canonical links, normalized title/creator evidence and module-specific relationships. Exact identifiers are strong evidence only when their entity type and edition are compatible. Conflicting identifiers, ambiguous editions and uncertain merges require review rather than a forced match. A title vote cannot authorize merging records. Hashes establish content evidence when available, not bibliographic identity; disabled hashing must not prevent metadata lookup. Matching must distinguish duplicate content, alternate representations and genuinely separate editions.

## 4. Shared metadata service and data flow

```mermaid
flowchart TD
  A[Ingestion, scan, manual edit, refresh] --> B[Resolve subject and effective policy]
  B --> C[Embedded evidence and registered parsers]
  B --> D[Provider gateway]
  D --> E[Local datasets]
  D --> F[Persistent cache]
  D --> G[Budgeted remote lookup]
  C --> H[Normalize and validate candidates]
  E --> H
  F --> H
  G --> H
  H --> I[Identity-compatible reconciliation]
  I --> J[User authority and field protection]
  J --> K[Canonical metadata commit and provenance]
  K --> L[Library and search events]
  K --> M[Optional permitted file writeback]
  I --> N[Review or deferred enrichment]
```

Manual editing uses the same canonical validation and alias services but does not need to invoke external providers. Ingestion supplies the effective processing profile; scheduled and manual refresh supply an equivalent authorized policy. A metadata operation may target a work, edition, item, shared entity or bounded group. Grouping allows one album lookup to serve many tracks and one work lookup to serve compatible editions without copying edition-specific data indiscriminately.

The service separates collection, normalization, identity validation, reconciliation, protection and application. Network calls and dataset reads must not hold canonical database transactions open. Commit a bounded set of changes and provenance together; dispatch indexing and dependent updates durably. Repeated execution must not create duplicate entities or relations.

## 5. Provider and parser architecture

Providers, embedded extractors, identifier parsers, reconciliation strategies and optional file writers register capabilities through the plugin-native architecture. Each implementation owns its configuration, dependencies, tests and versioned input/output contract. A provider may expose remote lookup, local dataset lookup, search, identifier resolution or artwork retrieval independently. The orchestrator requests capabilities, not named libraries.

A provider definition should declare stable provider and upstream-source identities; supported modules, entity types and fields; lookup methods and identifiers; configuration and credential schema; network requirements; default limits and applicable terms; cache policy; dataset manifest if available; and compatibility/version information. Providers return typed candidates and diagnostics, not direct mutations of canonical records.

| Result | Meaning |
|---|---|
| Found | One or more candidates with evidence and source identity |
| No match | Successful lookup with no matching record |
| Not applicable | Provider does not support this subject or lookup |
| Deferred | Policy, budget or cooldown prevents lookup now |
| Transient failure | Timeout, temporary service failure or other retryable error |
| Administrative failure | Invalid credentials, revoked access or incompatible configuration |
| Invalid response | Malformed or incompatible evidence; do not apply blindly |

Candidate records carry subject/entity type, field, raw value, normalized value where applicable, upstream identity, provider record identifier, retrieval method, retrieval time, dataset version or cache age, and available confidence or match evidence. Confidence is evidence, not an automatic extra vote. Provider-specific raw payloads remain separate from canonical metadata.

Provider enablement and weights are shared administration settings. Profiles select applicable providers and reconciliation mode. Credential secrets are not copied into profiles, logs, exports or candidate provenance. All remote calls, including plugin requests, must use the shared gateway or equivalent enforced controls. Arbitrary external executable plugin installation is V2; bundled adapters and contracts are V1.

## 6. Normalization and aliases

Normalization is field-specific and must precede voting. Preserve raw values so normalization can be repeated when policies change. Comparison normalization is not necessarily display formatting: case, whitespace and punctuation can be normalized for comparison without destroying the preferred title's typography or meaningful distinctions. Do not collapse distinct translations, editions, creator identities or scripts merely because a fuzzy comparison is close.

Language and genre aliases use the existing administrator-managed canonical mapping service. For example, `eng`, `en` and `English` resolve to one canonical language. `horror`, `slasher` and `indie horror` resolve together only if the administrator has configured that mapping. These examples do not prescribe universal genre equivalence.

Canonical references, not raw provider strings, drive filters, search, statistics and browsing. Multiple aliases of the same canonical genre contribute one value per source. Genre aggregation combines valid canonical genres across compatible evidence; unknown values follow existing genre administration policy and may remain blank. Do not invent a genre to fill a field. Unknown raw evidence can remain available for review without polluting the canonical taxonomy.

Alias rules apply to ingestion, manual/bulk edits, refresh, local datasets and plugins. Validate alias conflicts and cycles; avoid ambiguous mappings. Alias changes support targeted renormalization from retained evidence without remote calls. Preserve explicit user intent: a protected field's canonical reference may be migrated by an explicit authorized taxonomy operation, but ordinary enrichment cannot silently replace it. Update affected search and statistics through normal events.

## 7. Reconciliation strategies

Collect all enabled, applicable independent sources permitted by policy and available budgets. A bulk import may intentionally omit remote evidence; record the actual coverage rather than pretending all enabled providers responded. Embedded metadata is evidence, not an automatic override. User authority is applied separately.

### Equal-source consensus

For each compatible scalar field, group normalized candidates and count distinct upstream sources supporting each value. The highest count wins; a strict majority of configured providers is not required. Seven of twelve independent providers agreeing on a title wins over four and one. A single valid source can be accepted. No result, unavailable, deferred and invalid candidates abstain. Multiple results from one upstream must not create multiple votes for a field; resolve the upstream's compatible candidate or abstain when ambiguous.

### Weighted resolution

Wave 0 found per-field source ordering. Shared Metadata now implements consensus, numeric weights and field-specific priority/collection aggregation through the existing matching-rules settings. Weighted resolution sums one validated weight per independent supporting source. Four independent sources totaling twelve points can defeat seven totaling seven points. Identity compatibility and field protection apply to either strategy. See the [bundled provider contract, implementation and limitations](METADATA-PROVIDERS.md).

| Example candidate | Independent votes | Weighted points |
|---|---:|---:|
| Title A | 7 | 7 |
| Title B | 4 | 12 |
| Title C | 1 | 2 |

Consensus selects A; weighted mode selects B. This is illustrative, not a default weight assignment.

### Independence and ties

Open Library local dump, cached Open Library response and live Open Library API are transports for one upstream, not three independent votes. Registered mirrors likewise do not add votes. Adapters that reproduce another known upstream should declare that lineage. Prefer compatible existing metadata on a tie, then configured provider priority. If still unresolved, retain existing valid data or request review for required identity fields; do not choose based on nondeterministic completion order.

### Field-specific rules

| Field family | Resolution behavior |
|---|---|
| Titles and scalar descriptions | Compatible normalized consensus or weighted strategy; preserve display form |
| Creators and contributors | Resolve identity and role; preserve meaningful ordering |
| Languages | Canonical aliases at appropriate edition/representation scope |
| Genres and subjects | Aggregate valid canonical values, deduplicate; optional blanks allowed |
| Dates | Distinguish original publication, edition release and recording dates; preserve precision |
| Identifiers | Validate namespace, entity type and compatibility; conflicts require review |
| Series and episode relations | Preserve relationship identity, ordering and numbering semantics |
| Artwork and long descriptions | Select compatible evidence using configured preference and quality rules; do not concatenate incompatible descriptions |
| Technical properties | Prefer direct inspection of the actual representation over remote claims |

Field-specific selection rules beyond agreed consensus and aliases are proposed implementation defaults and must be validated against existing module services. No field-level winner may produce an incompatible edition assembled from unrelated candidates. Record selected values, alternatives, strategy, source coverage and reason for selection.

## 8. User authority, protection and provenance

Explicit user edits are authoritative at the correct entity scope. A manually corrected title remains authoritative even if every external provider disagrees. User edits are not ordinary weighted votes. Support field-level protection and explicit unlock using existing editing mechanisms where possible. Intentional clearing of a field must be distinguishable from an unpopulated field; otherwise enrichment would undo a user's decision to leave it blank.

Recheck protection and record revision at commit time, not only when a job starts. If a user changes a field while a remote request is in flight, the user value wins. Concurrent automatic jobs must not overwrite newer compatible decisions with stale snapshots. Bulk editing follows the same authorization and protection rules. Unlocking permits future automated reconciliation; it need not immediately discard the current value.

Provenance should retain canonical subject and field, selected value, source type (user, embedded, provider, local dataset, cache or system-derived), upstream identity, source record reference, retrieval and application times, processor/version, normalization and policy version, strategy, vote/weight totals and relevant conflicting candidates. User attribution follows existing access and audit policy. Retain sufficient evidence for explanation, review and alias renormalization without retaining every raw payload forever. Raw cache expiry must not erase essential provenance or field protection.

The UI should explain why a value was selected, distinguish user-protected fields, and allow authorized correction, unlock and review. Do not expose credentials, private provider responses or another user's restricted data through provenance.

## 9. Completeness, review and writeback

Completeness is module-specific and measures whether identity and required metadata are sufficient for safe publication, not whether every optional field is populated. A missing genre, ISBN or description alone is not a failure. Define and test required identity rules with each module; avoid inventing a universal mandatory field list. A usable file with sufficient identity may publish even if enrichment is pending.

| Situation | Outcome |
|---|---|
| Existing metadata sufficient; successful lookup adds nothing | Complete |
| Existing metadata sufficient; permitted sources deferred | Available, marked for enrichment |
| Optional fields blank after successful lookup | Complete under policy |
| Required identity missing or incompatible | Needs attention |
| Temporary provider failure | Defer and retry later if eligible |
| Permanent configuration failure | Administrative issue; retain usable metadata |
| Enrichment intentionally disabled | Complete under selected policy if identity sufficient |

A successful no-match is not a transport failure. Repeated no-match results for incomplete identity should lead to review, not an endless queue. Review should expose candidate identities, conflicting fields, missing required evidence and actionable resolution. Authorized users can select a match, correct fields, accept sufficient metadata, retry or dismiss an optional issue. Dismissal does not delete media.

Database enrichment, remote lookup and physical writeback are separate policies. Disabling remote enrichment still permits embedded/local evidence and alias normalization according to profile. Disabling database enrichment must not bypass mandatory identity and canonical registration. Physical writeback is optional, requires mount permission, and must use registered format-specific writers. Do not implicitly modify an external file or shared hardlink. Use safe artifacts, verify output and follow STORAGE.md and INGESTION.md commit rules. A failed writeback does not undo valid canonical metadata; report the requested operation's failure separately.

## 10. Persistent provider cache

Maintain an instance-wide persistent cache of normalized provider candidates before reconciliation, separate from canonical metadata and dataset indexes. Reuse across imports, scheduled refreshes, manual requests and modules where subject identity and authorization scope permit. A provider response should not be fetched again merely because a new file or user requested it.

Keys include provider/upstream identity, operation, entity type, stable identifier or normalized query, relevant locale and parameters, and any credential/access scope affecting the result. Version incompatible cache formats. Do not share private or account-specific responses across unauthorized users. Do not use a file hash as the sole metadata cache key.

| Entry type | Handling |
|---|---|
| Positive | Reuse until provider-aware expiry; stale evidence may be permitted by policy |
| Negative | Cache successful no-match for a shorter period |
| Transient failure | Short backoff record; never treat as a permanent no-match |
| Administrative failure | Suspend affected provider/credential scope until corrected |

Retention is provider-aware and bounded by storage limits and provider terms. Implemented defaults are seven days for positive and one hour for negative candidates; provider policy can override these within validated bounds. Failure backoff is separate from response freshness. Allow authorized cache refresh/bypass but never bypass rate limits. Coalesce concurrent identical requests across workers; recover abandoned in-flight claims. Cache normalized provider candidates with retrieval and implementation provenance before reconciliation so alias changes or strategy changes need not trigger fresh calls. Do not persist credentials or cache final reconciled values. See [the implementation guide](METADATA-PROVIDERS.md) for controls, acceptance evidence and limits. Preserve essential provenance independently of cache eviction.

Local lookup precedes cached and remote lookup within a provider where suitable. If local evidence is insufficient or stale, consult cache and then remote only when policy permits. Select one compatible contribution per upstream. An incomplete local dataset is not proof that a remote record does not exist. Cache keys and negative entries must distinguish dataset versions and lookup coverage where relevant.

Expose cache size, hits/misses, negative hits, stale use, coalesced requests, eviction and last maintenance. Cache clearing must not remove canonical metadata or active field protection. Scheduled expiry and size maintenance use the task registry.

## 11. Provider budgets and bulk policy

Remote provider limits are instance-wide, not per worker, user, module or batch. Enforce documented provider terms and configured limits, whichever is more restrictive. Support request-rate windows, daily budgets, concurrency, timeout and retry rules, with shared durable accounting across workers and restarts. Reserve interactive capacity where permitted without starving eligible background work. Do not rotate credentials, mirrors or endpoints to evade upstream restrictions.

A provider-wide circuit breaker prevents repeated failures from becoming one failure per file. Repeated transient failures suspend the affected provider across jobs; honor Retry-After and use bounded recovery probes before reopening. Authentication and access-denied failures require administrative attention where appropriate. Retry individual subjects later, including an eligible end-of-import pass, rather than immediately. A failed provider must not stop unrelated local or healthy provider processing.

Per-module bulk thresholds are configurable and apply across intake routes, not just browser uploads. The default browser count limit of ten is a separate intake policy. Large watched imports may not know their final size at discovery: use observed batch size and configured bulk policy, and switch remaining work safely once the threshold is reached. Record the effective decision. Global budgets still apply to small repeated batches.

| Bulk policy | Remote behavior |
|---|---|
| Embedded only | No external lookup; use available embedded evidence |
| Local/cache/embedded only | No remote requests |
| Defer remote | Publish sufficient media and enqueue eligible enrichment |
| Approval required | Hold remote lookup until authorized approval; budgets still apply |
| Normal lookup | Permitted remote calls within shared limits |

Threshold values must be tuned per module and host/provider configuration. Do not assume 200,000 files require 200,000 unique lookups: coalesce work, edition, album, artist and other shared subjects. Conversely, a single subject may require multiple requests; budget actual calls, including pagination and artwork requests, not merely item counts. Dry runs should estimate lookup exposure without performing remote requests by default. Report estimates as estimates, not promises of quota consumption.

## 12. Local metadata datasets and mirrors

Local datasets are first-class provider capabilities, not a separate canonical library. Initial V1 adapters are Open Library and MusicBrainz, conditional on format, licensing, attribution and resource testing. Other providers can be added through the same contract. No dataset redistribution or automatic download is assumed permitted until verified.

### Provider manifest

A registered dataset manifest describes supported components, official release discovery, official asset URLs, registered mirrors, formats, version identifiers, expected sizes where known, published checksums/signatures where available, license and attribution requirements, adapter compatibility and indexing requirements. Mirrors are alternative delivery sources for the same upstream, not additional votes. Custom administrator-defined mirror URLs are supported subject to network and integrity policy.

The provider settings UI offers **Download latest dataset**, registered mirror selection, custom mirror URL and import of an existing local archive from designated metadata storage. Show version, release date where available, components, expected download and expanded/index size, active version, progress, last update and actionable errors. Avoid requiring users to manually extract or index archives. Component selection is supported only where the provider format allows it.

### Installation and update lifecycle

```mermaid
flowchart LR
  A[Resolve release] --> B[Preflight space and permissions]
  B --> C[Download or import]
  C --> D[Verify asset]
  D --> E[Safe extraction]
  E --> F[Build isolated index]
  F --> G[Validate staged version]
  G --> H[Atomically activate]
  H --> I[Retire old version safely]
  D --> J[Failure: retain active version]
  F --> J
  G --> J
```

Download, verification, extraction and indexing run as cancellable background tasks with checkpoints where practical. Resume downloads where the server and asset identity support it; never append bytes from a changed release. Verify published checksums/signatures where available and clearly distinguish verified integrity from unavailable verification. Enforce URL/redirect validation, SSRF protection, archive path and expansion limits, supported format checks, and disk-space preflight for archives, expanded data, indexes and concurrent active/staged versions. Do not accept executable content as a dataset.

Index into isolated lookup storage. Benchmark PostgreSQL versus embedded lookup storage before selecting implementation; avoid adding a required database service without demonstrated need. Canonical library tables must not become a wholesale copy of provider dumps. Use indexed lookup and bounded reads; record dataset version in evidence. Activate only after schema and representative lookup validation. Existing readers must finish safely against their pinned version or retry; remove old versions only when no longer needed. Failed/cancelled updates leave the previous active dataset usable.

Support manual, notify-only and automatic update modes. Scheduled checks use the task platform; downloads/indexing respect shared resource limits. Retain downloaded archives according to policy (proposed default: remove after successful activation). Allow removal of datasets without deleting canonical metadata or provenance. Removing an active dataset must not silently enable remote requests against an offline-only profile. New activation makes pending subjects eligible for immediate local-only processing; remote work remains governed by its own schedule and budgets.

## 13. Deferred enrichment

Enrichment is an independent durable maintenance operation. Publish usable media with **Marked for enrichment** when required identity is sufficient but additional permitted lookup is deferred. This is not an ingestion failure or a reason to delay the batch report. Store pending logical metadata subjects, not duplicate file-level requests; retain links to affected canonical records and applicable policy. Do not merge incompatible editions or broaden permissions when coalescing subjects.

| State | Meaning |
|---|---|
| Not required | No additional work is needed |
| Marked for enrichment | Eligible pending work, including deferred retries |
| Enriching | Active bounded attempt |
| Enriched | Applicable permitted work completed, including successful no-new-data results when sufficient |
| Failed / unresolved | Retry exhausted, permanent failure or required identity needs review |
| Disabled | Policy explicitly disables enrichment |

The scheduler MUST choose a fresh random delay between 31 and 150 minutes after each completed cycle. The interval is nonconfigurable. Persist next eligible execution, prevent overlapping cycles across workers, and do not replay missed cycles after downtime. Batch size is small and internally bounded by workload and provider budgets. Oldest eligible work receives priority with fairness across modules. Administrators can enable, disable, pause/resume and request authorized manual work; these controls do not override budgets or the automatic cadence. Local-only work after dataset activation is a separate eligible task, not a remote scheduling bypass.

Each cycle resolves current subject identity and permissions, checks existing metadata, embedded evidence, datasets and cache, then performs only eligible remote calls. Reconcile candidates, recheck field protection at commit, persist provenance, update affected records and dispatch indexing. If a subject is deleted or superseded, reconcile or retire the queue entry without recreating deleted media. Retry transient failures later with bounded attempts and provider cooldown; do not immediately retry every file. A successful no-match completes a sufficiently identified subject; insufficient required identity enters review. Optional blanks alone do not justify endless retries. Retain unresolved reasons and manual retry paths.

Do not automatically requeue all enriched media after every dataset or provider update. Explicit refresh or configured maintenance policy determines scope. No per-cycle notifications; aggregate persistent exceptions and provider failures. Show status on detail pages and as a library filter/bulk action, not necessarily every grid card. Queue progress belongs in Tasks & Jobs.

## 14. Administration and operational visibility

Metadata administration owns provider enablement, credentials, weights, priorities, budgets, health, cache settings, dataset installation and alias management. Ingestion stage 05 owns selection of compatible providers and strategy for the effective processing profile; it references shared provider settings rather than duplicating them. Storage owns permission to write file metadata. Tasks & Jobs owns scheduling, execution controls and logs. Plugin installation and capability permissions belong to Plugins.

Provide provider health, last successful request, cooldown/next eligible time, request usage versus budget, cache effectiveness, dataset status and queue counts. Show actual coverage and reconciliation provenance in item detail/review. Support authorized bulk refresh, metadata-only reprocessing, alias-only renormalization, correction, unlock, accept sufficient metadata and retry. Exports and diagnostic logs must redact secrets and respect library visibility. Do not notify for every successful lookup; group exceptions by provider, cause and affected subjects.

Version configuration and support import/export without credentials. Future setup wizard can apply presets for offline-first, large migration and normal lookup behavior using the same APIs. Presets do not override provider terms, mount permissions or user protection. Keep cache key construction, indexing chunk sizes, retry implementation and enrichment jitter internal; expose meaningful retention, budget and behavior controls.

## 15. Scheduled tasks and execution boundaries

Register metadata tasks through the shared task registry: cache expiry/size maintenance, provider health/recovery, dataset release checks, download/verify/index/activate, alias renormalization, explicit refresh and adaptive deferred enrichment. Ordinary maintenance can use configurable cron schedules distributed across the week; deferred enrichment retains its fixed randomized interval. The proposed weekly metadata/cache and dataset check day is Tuesday, subject to task-platform configuration. Do not run broad remote refresh automatically merely because a maintenance window occurs.

Use pg-boss for bounded execution, durable application state for subject progress, and idempotent commits for recovery. Do not hold locks across remote calls. Respect shared CPU, memory, temporary disk, network and concurrency controls. Pausing ingestion need not pause metadata maintenance; pausing enrichment must stop new enrichment work safely. Cancellation retains valid canonical data and active datasets. Recover abandoned claims and dispatch intent without duplicating provider calls unnecessarily.

## 16. Security, privacy and correctness invariants

Provider requests disclose only necessary lookup data; do not transmit local paths, user notes, reading history or private identifiers unnecessarily. Respect provider terms, attribution, cache restrictions and credentials. Use scoped authorization for edits, refresh, dataset administration and exports. Validate untrusted provider payloads, URLs, artwork, archives and file tags. Bound payload sizes and parsing work. Plugins cannot bypass canonical validation, protection, rate limits or storage permissions. Preserve auditability of manual and automated changes. Avoid storing secrets in raw response caches or operational logs; isolate access-scoped evidence. Local-only policies must be testable with network access disabled.

## 17. Acceptance and release gates

| Scenario | Required result |
|---|---|
| 7 of 12 independent title votes | Consensus selects the seven-vote title |
| Weighted alternative | Configured weights determine the winner for compatible, independent sources |
| Local dump, cache and API for one provider | One upstream contribution |
| en / eng / English | One canonical language |
| Configured genre aliases | Canonical deduplicated genres; blank remains valid |
| Conflicting editions | No incompatible merge or field mixing |
| User edits during enrichment | User value and protection survive commit |
| Explicit user clearing | Remains blank until authorized unlock/change |
| Writeback disabled or external mount | Canonical update without source mutation |
| Hashing disabled | Metadata lookup still works |
| 50,000-book import with provider outage | Shared breaker prevents per-file repeated failures |
| 100,000 tracks | Shared album/artist lookups; bounded memory and requests |
| 200,000-file migration | Bulk policy, cache and local lookup prevent uncontrolled API exposure |
| Concurrent workers and manual refresh | Shared budgets and coalescing remain enforced |
| Offline dataset import | No remote calls under local-only policy |
| Failed dataset update or restart | Previous active version remains usable |
| Dataset activation during enrichment | Consistent versioned evidence and safe local-only work |
| Restart after downtime | No replay flood of missed enrichment cycles |
| No-match with sufficient identity | Complete, not endlessly retried |
| No-match with insufficient identity | Reviewable unresolved state |
| Alias change | Targeted renormalization without external requests |

Use synthetic fixtures, mocked providers and legally obtained datasets for load tests. Measure request counts, cache hit rates, queue growth, lookup latency, dataset disk requirements, memory, canonical commit throughput and time to first publication. Never stress-test public APIs with bulk live traffic. Validate module-specific completeness, existing weights, alias semantics and field protection against actual code before release.

## 18. Scope and implementation verification

V1 includes registered built-in provider/processor contracts, consensus and weighted resolution, canonical aliases, user authority and field protection, provenance, persistent cache, shared provider limits, bulk policies, local dataset management and initial tested adapters, deferred enrichment, administration and task integration. Arbitrary external executable plugins and first-time setup wizard are future scope; their contracts and reusable presets are V1 foundations. Additional dataset adapters can be added incrementally. Reader/player support is independent of metadata support.

Implementation evidence below now covers supported weight/update semantics, vocabulary/protection, completeness controls, cache retention/admission, existing physical writers and registered activation maintenance. Remaining technical verification includes broader canonical edition writers, dataset license/format compatibility, full-catalog benchmarks and live provider limits/cache terms. Do not infer platform or release acceptance from these functional checks.

This document follows INGESTION.md and ING-10–13 as the agreed baseline. TASK-04.10 correctly refers to ING-13. Production policy, deferred execution, backend contracts and implementation limits are documented in [Automatic metadata enrichment](METADATA-ENRICHMENT.md); specification statements alone do not establish completed acceptance.

## Administration Wave B implementation — 2026-12-07

[Administration evidence](ADMINISTRATION.md#wave-b-functional-implementation) records the implemented configuration surfaces and bounded acceptance. Acquisition, reconciliation, update permission and persistence remain separate concerns. Matching-rule documents now carry optional `fieldProviderWeights`, `updatePolicy`, `fieldUpdatePolicies` and `preserveArtwork`; omitted update rules preserve existing replace-eligible behavior. Field weights override provider weights; zero abstains in weighted consensus. The field-level Inherit provider weight action removes that override and restores the module provider weight, falling back to 1. Protected user values/clears always win over both layers.

The shared merger emits candidate eligibility/comparison evidence and selected values before update filtering. General and Priority reuse these services; no browser voting exists. Stored-evidence preview suppresses suggestion writes and reconciliation-record persistence while preserving the same normalization/selection rules. Explicit provider comparison is separately authorized, acquisition-constrained and budgeted, and never applies canonical changes. The shared request contract limits the initial preview to book/audiobook/album/movie subjects; edition choice is required when ambiguous.

Books EPUB OPF and adjacent JSON sidecars are the implemented physical writers. Other module/format choices are unavailable. Existing artwork is conservatively retained by the current artwork pipeline even when a preservation rule does not prohibit replacement. Provider outage does not revoke local media access. Provider/cache measurements represent actual retained rows/admissions, with no invented historical hit percentage. Ratings administration describes personal rating services and explicitly identifies the absent external aggregation service.
