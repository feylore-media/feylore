# Feylore — Administration architecture and UI redesign

**Status:** V1 target design; administration and processing configuration foundation in progress. The broader UI redesign is ongoing.
**Implementation:** [todo_admin.md](todo_admin.md)

**Administration Wave C (2026-12-08):** [Operations, measured monitoring, structured diagnostics, bundled capability lifecycle and implemented integration controls](ADMINISTRATION-WAVE-C.md). This evidence supersedes earlier operations/plugins placeholders and explicitly separates functional completion from large-library and release acceptance.

## 1. Purpose and scope

Administration is the configuration and operational control surface for a self-hosted Feylore instance. It must expose extensive configuration without requiring administrators to understand internal queue, database or processor implementation details. Common setups should be achievable through defaults and presets; advanced settings should remain discoverable. Preserve existing working functionality and configuration during the redesign.

This specification owns navigation, presentation, interaction and configuration ownership, not domain algorithms. The following specifications remain authoritative:

| Specification | Responsibility |
|---|---|
| [INGESTION.md](INGESTION.md) | Ten stages, policy resolution, processing and publication |
| [METADATA.md](METADATA.md) | Providers, canonical metadata, aliases, reconciliation, cache and datasets |
| [STORAGE.md](STORAGE.md) | Mounts, permissions, naming, transfers and retention |
| [TASKS_AND_JOBS.md](TASKS_AND_JOBS.md) | Execution, scheduling, recovery, resources and logs |
| [PLUGINS.md](PLUGINS.md) | Registry, contracts, permissions and extension lifecycle |

The implementation backlogs `todo_ingestion.md` and `todo_tasks.md` own domain delivery. `todo_admin.md` owns UI integration and migration, with cross-references rather than duplicate backend implementations. Existing code and APIs must be audited before work begins. MUST denotes a required behavior; SHOULD denotes a preferred approach.

## 2. Navigation and shell

The approved navigation order is below. There are 35 primary pages in eight groups; contextual detail pages do not count toward that total. Dashboard and Status are intentional placeholders, not release blockers for dashboard analytics or health visualization.

| Group | Pages in order |
|---|---|
| Overview | Dashboard; Configuration; Appearance; Fonts; Status |
| Library | Modules; Storage |
| Ingestion | Pipeline overview; Import policies; 01 · Discovery & intake; 02 · Validation & classification; 03 · Extraction; 04 · Identification & matching; 05 · Metadata enrichment; 06 · Conversion; 07 · Enhancement; 08 · Organization; 09 · Storage & verification; 10 · Publication & reporting |
| Metadata | General; Providers; Priority & aggregation; Formatting & vocabulary; Datasets & mirrors; Cache & API limits; Ratings |
| Operations | Tasks & jobs; Schedules; Execution history; Logs |
| Extensions | Plugins; Integrations |
| Access | Users; Roles |
| System | Audit log; Update |

Groups SHOULD collapse independently, persist expansion state per administrator, and automatically reveal the active route. Stage numbers are stable logical order, not draggable navigation. Use accessible active states, keyboard navigation, breadcrumbs for nested details, and a mobile navigation drawer. Direct links and browser history must work. Preserve selected module, format and policy between relevant pages; encode shareable nonsecret context in routes or query parameters where practical. Never expose credentials in URLs. Permission-filtered navigation is not a substitute for API authorization.

## 3. Shared UI and configuration model

Reuse the ongoing UI redesign's actual theme tokens, typography, spacing, responsive shell, controls and accessibility patterns. Do not create a second component library for Administration. Audit existing React components and routes first. Use shared page headers, contextual help, field groups, tables, search/filter toolbars, dialogs, status indicators, empty/loading/error states and confirmation patterns. Prefer dense readable tables for large inventories and progressive disclosure for advanced options. Use localization keys with human-readable fallbacks; fix raw labels such as `modules.music` and `modules.people` seen in the existing interface.

Every setting has one authoritative owner. Other pages may display its effective value, explain inheritance, link to the owner, or edit the same shared setting through a common component and API. Do not persist duplicate copies. Explicit profile overrides are distinct scoped values, not competing global defaults.

Configuration editors MUST distinguish inherited, explicit, unavailable, restricted and mandatory values. Show the source of an effective value and a reset-to-inherited action. For ingestion, resolve instance defaults → module defaults → matching file-type profile → mount assignment/permitted override → authorized import override, subject to deterministic profile priority. Server resolution is authoritative. Mount permissions, core gates, provider budgets and live resource limits always constrain the result. Policy edits affect future work; existing snapshots remain stable unless explicitly reprocessed. Revocations and safety limits take effect at safe operation boundaries.

Use validated forms with meaningful field errors, explicit save/cancel, unsaved-change protection, and concurrency/version conflict handling. Never silently replace another administrator's edits. Show consequences before destructive or broad changes. Preview imports and policy changes without writing media, publishing records or spending remote lookup budgets. Configuration exports omit secrets; imported settings validate dependencies and cannot silently grant destructive permissions or install executable code. Use versioned schemas and shared APIs so the future setup wizard can reuse the same presets and validation. Do not implement the wizard here.

## 4. Overview

**Dashboard and Status:** retain navigable placeholder pages with clear wording and links to existing useful operational views. Do not display fabricated health metrics or build new dashboard subsystems in V1 solely to fill these pages. Preserve any existing useful status information during migration.

**Configuration:** instance identity, general defaults, locale, timezone and other truly instance-wide settings. Domain-specific settings remain with their owners. Timezone changes explain effects on schedules and display; do not silently change existing explicit schedule timezones. Show validation and configuration provenance where relevant.

**Appearance:** instance default theme, available registered themes, branding and supported presentation settings. Reuse the existing theme system and preserve user-level preferences. Instance defaults must not overwrite explicit user theme choices. Theme previews should not require saving; theme availability and lifecycle link to Plugins. No arbitrary executable theme content in V1.

**Fonts:** administrator-managed instance font collection at `/admin/system/fonts` (`fonts.manage`). Upload WOFF2/WOFF/TTF/OTF with licensing and shared-availability guidance. Configure user upload permission (disabled by default), quotas, and the instance default application font. Disable/remove shows preference impact counts; built-in fonts cannot be removed through normal administration. Uploaded fonts remain after contributor account deletion without retaining personal identifying names. See [FONTS.md](./FONTS.md).

## 5. Library

### Modules

Show all registered media modules with enabled/disabled state, availability, supported capabilities and configuration status. Provide individual module detail pages for general domain settings and feature availability. Disablement must explain effects on library visibility, active work and schedules; it must not delete media or canonical records. Domain-specific processing settings link to Ingestion, metadata settings to Metadata and destinations to Storage. Do not infer supported ingestion or playback formats from module enablement alone.

### Storage

Show each configured mount, path, role, ownership, assigned modules, availability, capacity where measurable, and relevant policy references. Mounts are logical runtime paths, not necessarily distinct Docker volumes. Individual mount pages expose role and external manager designation, permissions, hashing, hardlinks (off by default), naming patterns, destination assignments, retention constraints, capacity and validation results. Use the existing naming service and show example expansions. Unknown metadata-dependent names are provisional.

Support add/edit/validate/disable operations with impact previews. Validate path containment, overlapping roots, runtime access and ownership constraints server-side. Distinguish unavailable from empty; never imply an offline mount is safe to purge. External Arr-managed mounts default to in-place processing with no implicit source mutation. Hashing may be disabled without disabling enrichment. Hardlinks require explicit mount permission and must not allow in-place mutation of shared bytes. Link scan/reconciliation actions to registered tasks. Mount removal and physical file deletion are distinct operations; neither is implied by editing a mount.

## 6. Ingestion overview and import policies

Pipeline overview replaces the existing Processing summary cards. Provide module, actual file type, import policy and optional mount selectors. Show effective destination, source ownership, selected implementations, stage enablement, ordered hooks, skip/defer reasons, required core gates, metadata source eligibility, retention and validation warnings. Each stage links to its configuration with context preserved. Distinguish a hypothetical preview from an actual running import. Show batch activity and link to Operations and exception review rather than creating a second job controller.

Import policies are named, versioned, reusable profiles targeting file types first, optionally modules and mounts. Provide list/search, create, edit, clone, import/export, explicit priority, assignment and dry run. Show conflicting routes and missing dependencies before activation. Expose stage enablement, implementations, hooks, metadata selection/strategy, conversion target, enhancement, hash/dedup, original retention, naming reference, destination, failure and notification policy. Show effective permissions and provenance. A profile cannot override a mount denial. Presets for managed EPUB, preserve-format, external and offline bulk are illustrative; actual defaults must be validated against supported capabilities. Do not silently change active imports when saving a profile.

## 7. Ten stage pages

All stage pages share a header, context selectors, purpose, input/output explanation, effective settings, operation list, compatible processor selection, before/primary/after ordering, failure policy, resource policy reference and validation/preview. A stage can contain multiple independently selectable operations. Mandatory core checks are visibly locked. Hooks declare positions and dependencies; allow explicit reorder within a position and validate server-side. Do not offer incompatible processors as valid selections or silently substitute a missing implementation. Plugin-specific settings render from registered schemas where practical, with specialized editors where needed.

| Stage | Page-specific controls and information |
|---|---|
| 01 · Discovery & intake | Intake adapters, watched sources, stability/grouping policy, browser soft upload limit (default 10 files, configurable), intake failures; no equivalent cap on mount imports |
| 02 · Validation & classification | Supported formats, validators, module routing, unsupported/ambiguous handling, required validation gates |
| 03 · Extraction | Embedded metadata, identifiers, technical inspection, artwork and companion extraction; compatible extractors and artifacts |
| 04 · Identification & matching | Identity evidence, edition matching, duplicate policy, hash availability, review rules; link shared matching settings |
| 05 · Metadata enrichment | Enabled/selected providers, reconciliation and persistence references, bulk remote eligibility, completeness and deferred behavior; link Metadata pages |
| 06 · Conversion | Target formats, compatible registered converter selection, skip compliant inputs, failure policy and output validation; Storyteller upgrades EPUB and Foliate converts supported FB2/MOBI/AZW/AZW3 content |
| 07 · Enhancement | Media Overlays, alignment, artwork or other registered enhancements, companion requirements, optional deferral, resource policy |
| 08 · Organization | Naming pattern references, destination routing, collision policy, provisional path preview; link Storage |
| 09 · Storage & verification | Effective transfer mode, ownership, hash policy, verification, retention and recovery constraints; mandatory safe commit protocol |
| 10 · Publication & reporting | Incremental publication, notification recipients and exception summaries, partial/review/failed outcomes; mandatory canonical registration |

Stage pages configure behavior, not arbitrary stage reordering. Optional stages may skip or defer; required checks cannot be disabled. Do not expose internal flush sizes, leases, jitter values or transaction tuning as routine settings. Show resource limits inherited from Operations rather than duplicating them. For external mounts, preview partial pipeline and existing reference rather than suggesting a move. Stage 10 must not imply that source retirement is permitted before verified storage and durable registration.

## 8. Metadata administration

Metadata is shared by ingestion, manual edits, bulk edits, refreshes and scheduled tasks. Preserve the existing provider configuration, field source order, vocabulary hierarchy, aliases, custom fields and ratings interfaces where practical. Extend them rather than create parallel systems. Use consistent module selectors, inherited defaults and clear field scope (work, edition, item or relevant module entity).

### General

Expose default consensus versus weighted reconciliation, metadata persistence (Feylore only, supported file writeback, sidecar), matching preferences, completeness rules, automatic refresh policy, deferred enrichment enablement and review behavior. Canonical database updates are independent of physical writeback. Show mount restrictions and user field protection as mandatory constraints. Language and genre aliases are applied through the shared canonical service, not optional bypass toggles. Unknown genres may remain blank; raw evidence remains available for review. Deferred enrichment interval is fixed randomized 31–150 minutes; show next eligible run, pending count and pause state, not an interval editor.

### Providers

List applicable providers by module, origin, capability/field coverage, availability, configuration and health. Support enablement, credential configuration, connection tests, field details and provider-specific settings. Distinguish disabled, unimplemented, missing credentials, unavailable, rate-limited and healthy states. Never show stored secret values in plain text or include them in exports. Connection tests are explicit authorized operations subject to shared budgets. Local dataset/cache/live access for one upstream provider must not appear as independent votes. Link dataset and API limit details. Personal social account credentials are not provider credentials.

### Priority & aggregation

Retain existing field source ordering; extend with consensus/weighted selection, provider and field weights, deterministic tie preferences and field-specific reconciliation rules. Show applicable sources and abstentions, exact identifier/edition matching, canonical normalization, provenance and user authority. User edits are not a weighted vote. Explicitly cleared protected fields remain protected. Do not allow technical inspection facts or validated identifiers to be arbitrarily replaced by a popularity vote.

Provide a reconciliation preview using existing evidence or explicitly requested budgeted lookups. Show raw and normalized candidates, contributing independent sources, abstentions, scores/counts, tie resolution, selected value and protected fields. Preview must not write canonical metadata. Example: seven of twelve enabled sources agree, three disagree and two abstain; show seven of ten responding sources as well as coverage of twelve enabled sources.

### Formatting & vocabulary

Preserve language, genres, tags and custom fields. Support canonical genre hierarchy, search, module filters, term counts, add/edit/move child, alias management and safe merge/delete previews. Show raw aliases and canonical target (e.g. eng/en/English). Avoid creating uncontrolled genres from provider strings. Show impact of alias changes and offer targeted renormalization through Tasks & Jobs without new remote calls. Respect protected user fields and distinguish canonical vocabulary changes from overwriting user metadata. Validate cycles, duplicate aliases and conflicting mappings. Custom fields retain type, scope and validation; destructive schema changes require explicit review.

### Datasets & mirrors

Show registered dataset adapters, active version, available update, source/mirror, size, disk requirements, indexing status and last successful activation. Initial planned adapters are Open Library and MusicBrainz, subject to licensing and implementation validation. Support download latest, registered or validated custom mirror, local archive import, manual/notify/automatic update policies, progress/cancel and safe removal. Use staged indexing and atomic activation; failed updates preserve the previous working dataset. Link jobs and diagnostics. Do not claim checksum verification where none exists; show actual integrity evidence.

### Cache & API limits

Show provider cache hit/miss, freshness, negative results, size, retention, shared request budgets, concurrency, circuit state, cooldown, recent failures and module-specific bulk thresholds. Expose permitted cache maintenance and remote lookup policy (local/cache only, defer, approval, etc.) through shared services. Respect provider terms and hard limits across all workers and callers. Manual refresh and test connections cannot bypass safety budgets. Distinguish no match from transport/auth/rate-limit failure. Avoid immediate retries per file during provider outages. Show deferred queue and unresolved review links; no automatic repeated lookup of complete items solely because no additional metadata was found.

### Ratings

Retain existing rating configuration and distinguish provider ratings, normalized aggregate ratings and personal user ratings. Show source enablement, supported scales, normalization and aggregation rules where implemented. Do not overwrite user ratings with provider aggregates. Verify existing semantics before expanding controls.

## 9. Operations

Tasks & Jobs owns execution controls, not domain configuration. Reuse registered task definitions and pg-boss-backed services; never expose raw queue mutation as a normal admin action.

| Page | Required presentation and controls |
|---|---|
| Tasks & jobs | Active/queued/blocked tasks, batch progress, throughput, worker health, queue depth/age, resource contention, task detail and supported start/pause/resume/stop/restart/cancel/retry actions |
| Schedules | Registered tasks, enabled state, cron/simple editor, timezone, next/last run, overlap/missed-run policy, run now, weekly calendar and presets; fixed adaptive enrichment shown separately |
| Execution history | Durable outcomes, attempts, stage/job drilldown, exception filters, retry eligible work, redacted export and links to domain records |
| Logs | Structured searchable operational events, severity/time/component filters, correlation IDs, bounded pagination, retention and redacted diagnostics |

Controls must show what they actually do: pause stops admission at safe boundaries; stop/cancel does not roll back completed publication; restart preserves completed work. Unsupported actions are disabled with reasons. Show pending requests until acknowledged by backend. Do not claim success from a button click alone. Use the weekly schedule defined in TASKS_AND_JOBS.md, with configurable ordinary schedules and fixed adaptive enrichment. Maintenance is non-destructive by default. No Docker socket access.

Large batches require server-side pagination, bounded polling or existing event subscriptions, virtualization where useful, aggregate counts and grouped exceptions. Avoid fetching or rendering 200,000 rows at once. Preserve filters during drilldown and return navigation. Operational logs, durable execution history and audit logs are distinct, with separate retention and permissions.

## 10. Extensions

### Plugins

Provide Installed and Discovery views. Installed includes bundled implementations and integrations registered as plugins, not only third-party packages. Show origin, version, compatibility, capabilities, availability, enablement, dependencies, permissions, selected profiles, active tasks and dependent schedules. Detail pages link to the authoritative capability configuration. Disable/upgrade/removal previews must identify affected work and never silently substitute a processor or delete user media. One plugin may expose multiple independently selectable capabilities.

Discovery in V1 may be a curated catalog or informational view of available compatible extensions; clearly distinguish bundled, available, planned and unsupported. Do not imply that arbitrary external executable installation is available. V2 external execution requires isolation and permission foundations described in PLUGINS.md. Storyteller and Foliate-js are bundled, tested publication converters whose selectable format pairs come from the capability registry.

### Integrations

This page focuses on external account/service connectivity, especially social integrations. A service may use a plugin adapter internally without sharing its administrative purpose. Instance administrators control availability, instance credentials if needed, permitted scopes and synchronization restrictions. Users connect personal accounts in their own profile, choose synchronization preferences, inspect status and revoke access. Personal credentials must not be visible to administrators through normal UI. Separate provider lookup credentials from account integration credentials, even for the same service (e.g. Hardcover). Future club integrations belong to club configuration and are not automatically V1 commitments. Do not imply unsupported integrations are functional.

## 11. Access

Retain Users and Roles. User administration exposes account status, assigned roles and permitted management actions; role administration exposes permission definitions and assignments. Audit existing authorization model before changing it. Validate every operation server-side; prevent accidental loss of required administrative access using existing or verified safeguards. Confirm destructive account operations and explain effects on ownership and history. Avoid exposing personal integration secrets. Preserve user preferences and existing permissions during migration.

## 12. System

**Audit log:** security and administrative events, including actor, action, target, timestamp and outcome, with redacted change details where supported. Provide filters, pagination and authorized export. Do not mix per-file processing logs into audit history. Retention and access follow security policy.

**Update:** informational GitHub release check and changelog, not an updater. Show installed version/build, latest known compatible channel release, last checked, check failure/unknown state, release notes and release link. Compare versions correctly, including prereleases if channel support is enabled. Use bounded network requests and cache results; optionally register scheduled checks and administrator notifications through Tasks & Jobs. Private repository access may require an explicitly configured scoped credential; never expose it or require a broad token unnecessarily. Render release notes safely. No automatic container replacement, shell execution or Docker socket. Stable/prerelease channels and scheduled checks are proposed extensions of the minimal V1 check; verify actual repository release workflow before implementation.

## 13. Implementation and delivery

Administration is a greenfield redesign within the ongoing Feylore UI redesign. Existing administration routes, components, APIs, settings and configuration structures may be replaced, consolidated or removed where appropriate. There are no legacy compatibility requirements. 
The administration interface must adopt the shared design system, components, typography, theme tokens and responsive patterns established by the broader UI redesign.

## 14. Acceptance and release gates

- All 35 primary routes appear in the approved order; placeholders are honest and navigation works on desktop/mobile.
- Existing settings, credentials, aliases, naming patterns, roles and theme preferences survive migration and reload.
- Administrator can explain an EPUB's effective pipeline, ordered hooks, destination and retention without running it.
- External Arr mount preview skips mutation and honors no-hash/hardlink restrictions; mandatory gates remain locked.
- Metadata preview demonstrates consensus, weights, abstentions, aliases and protected user fields; no unintended writeback or remote request.
- Dataset update failure leaves active version intact; provider outage is visible without retry storms.
- A large import can be monitored, paused, resumed and retried with completed work preserved; UI remains responsive with 200k records.
- Schedule editor validates timezone/cron and displays fixed deferred enrichment without an editable interval.
- Plugin discovery cannot install arbitrary executable code in V1; incompatible selections are explained.
- User integration credentials remain isolated from instance provider credentials; revocation works where supported.
- Update check handles private repository, offline and no-release states without falsely claiming current version is latest.
- Authorization, redaction, keyboard navigation, focus, responsive layout, localization, loading/error states and visual regressions are tested.

## 15. Scope and verification

V1 includes administration navigation and interfaces for verified V1 capabilities; Dashboard and Status remain placeholders. Future setup wizard, external executable plugin installation, marketplace and automatic updates are not required. The configuration foundation has permission-filtered navigation, versioned ingestion profiles and snapshots, six editable instance presets, validated resource admission, format-compatible registered publication conversion selection, and applicable metadata settings. General scheduling, advanced diagnostics and external executable plugins remain outside this wave. The broader administration design and acceptance gates remain in progress; implementation evidence and open items are tracked in the administration, ingestion, and task backlogs.


### Publication reporting milestone - 2026-12-06

Stage 10 and Import policies expose settled/intervention summary controls through existing policy inheritance, previews and snapshots. Activity / Ingest provides owned batch reports, bounded item pages, grouped exceptions, existing authorized actions and JSON/CSV page exports. Notification preferences remain separate from mandatory publication/indexing/report integrity. Additional recipient configuration does not grant access to private intake reports. See [implementation, acceptance and limitations](INGESTION-REPORTING.md). General scheduling, comprehensive maintenance and performance optimization remain separate work.

## Wave A functional implementation

[Wave A evidence](ADMINISTRATION-WAVE-A.md) records completed applicable ADMIN-00-09 behavior, contextual routes, configuration revisions, storage impact controls, runtime capability selection and representative acceptance. Earlier foundation-only gaps are superseded for these paths. Dashboard and Status remain intentional placeholders; comprehensive Metadata and operational monitoring remain outside this milestone.

## Wave B functional implementation

Administration Wave B continues from `cd903ac` and closes the applicable implemented capability set in ADMIN-10–12. General, Providers, Priority & aggregation, Formatting, Datasets & mirrors, Cache & API limits and Ratings retain their established destinations and shared administration styling. Stage 05 links authoritative metadata settings; profile acquisition overrides and effective sources remain in the existing Import policies/pipeline resolver.

| Concern | Owning implementation and functional result |
| --- | --- |
| Acquisition and completeness | `MetadataGeneralPage.tsx`, `metadata-enrichment.ts` and existing enrichment services expose module ordinary/bulk modes, thresholds, required identity, optional desired fields, enable/pause, actual persisted next run and fixed randomized 31–150-minute scheduling. Subject pages are bounded and filterable by state; unresolved subjects have authorized retry. |
| Reconciliation | `MetadataRuleControls.tsx`, `metadata-settings.ts`, `policy.ts` and the existing `merge.ts` expose equal/weighted consensus, provider priority, field/provider weights and collection-compatible aggregation. Server validation rejects negative/nonfinite weights, inapplicable providers/fields and scalar union. Ties retain equivalent existing metadata, then configured source order, then normalized lexical order; priority uses order first. Missing/unavailable fields abstain and upstream identity deduplicates transport variants. |
| Update authority | Module and per-field replace/fill-missing/preserve controls and independent existing-artwork preservation use the shared merger. Protected values, including explicit null clears, remain outside voting. Existing relational authors/artists, genres, narrators and book series are considered for fill-missing policy; extraction fallbacks cannot reintroduce rejected artists/narrators. The artwork pipeline remains conservative about replacing existing artwork; disabling preservation does not force replacement. |
| Persistence and mounts | General distinguishes database canonical persistence from implemented Books EPUB OPF writing and adjacent Feylore JSON sidecars. Unsupported module/format writers are disabled. Storage permission/ownership/hardlink explanations and the first bounded mount capability page link to authoritative Storage details. No physical-writing capability or permission is inferred from metadata acquisition. |
| Provider inventory | Descriptors expose implementation/contract version, upstream, modules, lookup methods, fields, artwork/rating declarations, datasets, enablement and availability. Planned descriptors remain distinct. Instance lookup secrets stay separate from personal integrations and are never returned. Connection tests without an implementation return an unsuccessful result instead of placeholder success. Tests, refreshes and explicit comparisons use existing provider admission. |
| Explainable preview | `POST /api/v1/metadata/reconciliation/preview` validates the shared request contract and existing domain access for Books, Audiobooks, Albums and Movies. Stored candidates pass through existing normalization and merger in read-only preview mode: no remote requests, canonical/provenance writes or vocabulary-suggestion writes. Multiple editions require explicit selection. The response shows raw stored evidence, normalized comparison keys, upstream/exclusion status, weights, winner score/alternatives, selected value, protected state, effective update policy and proposed final value. Explicit comparison is a separate authorized action using existing budgeted lookups and current acquisition restrictions; response-cache writes are permitted, canonical writes are not. Apply remains a separate existing editor/refresh operation. |
| Vocabulary | Existing language, genre hierarchy/module filtering/search/counts, unknown-term review and custom-field type/scope controls remain authoritative. Added usage/alias/child/rating impact, proposed-parent explanations and transactional same-kind leaf merge. Merge preserves library relationship rows, transfers the old canonical spelling/aliases and blocks children/rating references. Alias conflicts roll back the entire replacement rather than destroying previous aliases. Registered `maintenance.aliases` performs separately requested domain-targeted normalization without network, extraction or conversion. |
| Datasets | Open Library and MusicBrainz inventory shows installed/active versions, official release source/size, optional observed volume capacity, latest successful activation, integrity evidence, indexing checkpoints and failure reasons. Existing mirror/check/import APIs, local authorized-root archives, update policies, quotas, retained archives, eligible failed/cancelled retry, shared execution cancellation and inactive removal are exposed. No download occurs on page load. Failed activation preserves the prior valid dataset; activation uses durable `maintenance.dataset-local` work instead of a full-library refresh. |
| Cache and operations | Existing limits/retention plus measured positive/negative/failed entry counts, bytes, expiry timestamps, active/waiting request counts, request budgets, breaker and cooldown state are shown. Shared admission records the last redacted transport/authentication/rate-limit/upstream-server failure reason/time under `metadata.failure.<upstream>` in system settings. No response bodies or credentials are stored there. Historical hit percentage and latency are explicitly unmeasured. Cache cleanup, metadata maintenance/provider recovery, execution reports and schedules reuse registered task infrastructure. |
| Ratings | Existing personal rating configuration, dimensions, normalization/weights and outbound posting remain intact. The page explicitly separates these from external metadata ratings. There is no implemented external-rating aggregation service to configure; no new ratings integration was invented. |

### Wave B validation — 2026-12-07

Native Windows, Node 26.12.1, installed local CLI entry points, PostgreSQL 16 in temporary isolated test containers/databases, mocked provider responses. The pinned pnpm launcher was inaccessible under the sandbox, so commands invoked installed CLI files directly. No Docker application image, release build or publication was performed.

- `node node_modules/vitest/vitest.mjs run --config vitest.unit.config.ts tests/metadata-merge.test.ts tests/metadata-edition-safety.test.ts tests/metadata-module-resolution.test.ts tests/metadata-persistence.test.ts tests/metadata-provider-policy.test.ts tests/custom-metadata-fields-validation.test.ts`: 37 passed; the final six-file selection again passed 37/37. Final merge/plugin-contract evidence, including actual tie resolution, passed 22/22 across two files.
- Focused integration selection `administration-wave-b.test.ts metadata-provider-infrastructure.test.ts metadata-enrichment.test.ts`: 41 passed. Cross-domain access and credential/rating-capability cases were then added; final `administration-wave-b.test.ts` run passed 7/7.
- `metadata-ingest.test.ts`: 7/7 passed in a separate fresh database, including restored embedded/sibling cover ingestion.
- Earlier focused `metadata-formatting-service.test.ts` and `metadata-datasets.test.ts` selections passed, exercising vocabulary validation and failed-update preservation with the existing adapters. No migrations were added or changed.
- `tests/administration-wave-b-browser-smoke.mjs`: passed seven Metadata destinations at 1440×900 and 390×844 in light and dark themes, viewport fit, acquisition save/reload and weighted strategy persistence. Final changed forms were additionally checked and captured at desktop/dark and mobile/light sizes. Screenshots were inspected; artifacts are local/ignored under `.acceptance/wave-b`. This is representative browser coverage, not exhaustive keyboard/screen-reader or provider interoperability acceptance.
- `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` and the equivalent `tsconfig.server.json` command: passed. Changed TypeScript/TSX/MJS files passed `node node_modules/eslint/bin/eslint.js <changed files>` with no warnings. New and substantially edited code was formatted; unrelated pre-existing formatting was retained in minimally edited files. `git diff --check`: passed.
- `maintenance.test.ts` in a fresh database: 15 passed, 3 failed. Metadata update-policy, targeted alias and activation-driven local-only enrichment checks passed. The three failures are native-Windows backup cases: expected policy-save 200 received 422, and two operations returned `postgres_backup_requires_linux`. No platform exclusions were added. An earlier name-filtered run on reused state had 4 passed, 2 failed, 19 unselected/skipped; fresh complete-file execution resolved those metadata cases and exposed the separate backup platform limitations.

Intermediate runs exposed test-state leakage (matching/source policies and cache assertions), empty JSON POST headers in the new test helper, and a too-strict artwork guard. Fixtures now restore changed policy state and use unique provider identities; fresh databases were used for final execution. The artwork guard now checks update permission independently from whether reconciliation produced a candidate. No assertions were skipped or weakened to claim success. Existing pg concurrent-query deprecation warnings remain visible.

One unrelated test fails at both the unchanged starting commit and the changed tree: `tests/music-ingest.test.ts:149`, “enqueues album import via API”, expects 202 but receives 403. The unchanged `cd903ac` archive was tested in its own fresh database: 2 passed, 1 failed. This is an existing import-authorization fixture mismatch; it was not repaired as metadata administration work.

### Wave B applicability and remaining acceptance

No new providers, dataset adapters, schedulers, executable plugins, taxonomy or reconciliation engine were introduced. Dedicated People, TV-show/episode, podcast and track reconciliation previews are not implemented by the four-family preview contract. Unsupported physical writers, external rating aggregation, historical hit/latency metrics and indefinite administrative authentication suspension remain explicit capability limits. The mount summary is bounded to 32 rows and links Storage paging; dataset versions retain the existing 20-version inventory bound. Dataset download Range continuation, full-catalog sizing, artist-level coalescing, special end-of-import retries, live provider compatibility/terms review, Linux/ARM64 and broad accessibility/performance/release acceptance remain in their owning backlogs. Wave C, monitoring redesign and release preparation are outside this milestone.

### Wave B milestone verification — 2026-12-08

The working tree started clean at `ed3a812`, which already contains the Wave B implementation, tests and documentation. The milestone follow-up preserves that commit and adds bounded label/discovery/inheritance corrections and verification.

All six metadata configuration modules are covered: Books, Comics, Audiobooks, Music, Video and People. English Music/People labels are present, and tabs now fall back to the established module catalog if a translation key is unavailable. English fallback is tested for en, en-GB, fr and de without generating translations. General retains the existing TTRPG→Books, Podcasts→Audiobooks and Movies/TV→Video mapping; this does not change domain identity. Acquisition profile overrides remain in the existing ingestion resolver; reconciliation/update settings remain authoritative module settings.

Source ordering has a visible native Edit button, named for its field, with add/remove, arrow movement and existing drag support. Matching & reconciliation exposes field strategies/weights through a named disclosure. Clearing a field strategy restores the saved module strategy; Inherit provider weight removes only the field/provider weight entry so the module provider weight (or default 1) applies. Update-policy disclosures are labelled separately.

Verification: the focused rendering/reconciliation selection passed 27 tests; `administration-wave-b.test.ts` passed 8/8 against fresh isolated PostgreSQL, including source ordering and independent save/reload/inheritance for all six modules. Interactive browser checks exercise provider movement, saved field strategy/weight, weight inheritance reset and strategy inheritance reset, while retaining the previous seven-destination desktop/mobile checks. The final browser run passed desktop/dark and mobile/light editing, persistence and inheritance checks. Both application/server TypeScript checks, scoped ESLint and whitespace validation passed. The earlier 27-test unit selection includes the label fallback and visible source control; no unchanged comprehensive matrix was repeated. The first browser attempt encountered a transient empty tab DOM during development reload; the final test waits for all six tabs and retains the exact label assertion. The existing music 403 reproduction at `cd903ac` remains authoritative; this review additionally compared unchanged failure paths. Windows backup guard/registry/routes/tests are unchanged from `cd903ac` and reject non-Linux before metadata runs. Both failures remain open in their owning backlogs. No comprehensive release matrix, push, publication, tag or Wave C work is included.


## Wave D access, security audit and system administration

[Wave D evidence and individual ADMIN-00–17 reconciliation](ADMINISTRATION-WAVE-D.md) describe the implemented access lifecycle, explicit privilege ceilings and serialized final-effective-administrator protection; independent redacted security audit; and informational official-release checks through shared tasks, schedules and notifications. Account/role/settings fingerprints protect UI drafts. Existing authentication, module grants, library membership and privacy remain authoritative. Shared/retained account references block deletion and offer disable; no general ownership transfer is implied. Dashboard/Status remain intentional placeholders. See the evidence for exact API/browser commands, functional gaps and separate acceptance limits.
